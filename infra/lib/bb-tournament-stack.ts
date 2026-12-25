import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import * as schedulerTargets from 'aws-cdk-lib/aws-scheduler-targets';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as apigwv2integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as route53targets from 'aws-cdk-lib/aws-route53-targets';

export interface BbTournamentStackProps extends cdk.StackProps {
  /**
   * Custom domain for the CloudFront distribution + the ACM certificate (already issued in
   * us-east-1) to serve it with. Both optional: omitting them keeps the stack on the free default
   * `*.cloudfront.net` domain, exactly as before this domain was purchased.
   */
  domainName?: string;
  certificate?: acm.ICertificate;
}

export class BbTournamentStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: BbTournamentStackProps) {
    super(scope, id, props);

    // --- Tournament data storage: one JSON object per tournament, no database ---
    // Versioning used to be on here, but it kept a noncurrent version on every single write
    // (every result submission, every admin tweak) and piled up far too many objects. Replaced by
    // an explicit backup copy (storage.backupTournament) taken once per round launch instead — the
    // lifecycle rule below is kept only to age out whatever noncurrent versions already
    // accumulated from before this change.
    const dataBucket = new s3.Bucket(this, 'DataBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      lifecycleRules: [
        {
          noncurrentVersionExpiration: cdk.Duration.days(30),
        },
      ],
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // --- Public roster image uploads: one object per team, key has no extension,
    // the browser-set Content-Type at upload time is what's served back. ---
    const assetsBucket = new s3.Bucket(this, 'AssetsBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      cors: [
        {
          allowedMethods: [s3.HttpMethods.POST, s3.HttpMethods.PUT],
          allowedOrigins: ['*'],
          allowedHeaders: ['*'],
          exposedHeaders: ['ETag'],
          maxAge: 3000,
        },
      ],
    });

    // --- API Lambda ---
    const apiFunction = new lambda.Function(this, 'ApiFunction', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', '..', 'backend', 'dist')),
      memorySize: 256,
      // Was 10s; bumped for the match-sheet log download (handlers/logs.ts), which can page
      // through a full week of this shared Lambda's own log volume (every invocation, including
      // every 60s poll from every open page) — comfortably fast for every other route, but
      // FilterLogEvents over that much volume can take a while. logs.ts also self-limits to a
      // time budget well under this so it returns a (possibly partial) result instead of being
      // killed mid-request.
      timeout: cdk.Duration.seconds(30),
      // Without this, the auto-created log group keeps everything forever. Covers both the normal
      // per-invocation streams and the dedicated match-sheet-events stream (matchSheetLog.ts) —
      // one group, one retention setting.
      logRetention: logs.RetentionDays.ONE_MONTH,
      environment: {
        DATA_BUCKET_NAME: dataBucket.bucketName,
        ASSETS_BUCKET_NAME: assetsBucket.bucketName,
      },
      architecture: lambda.Architecture.ARM_64,
    });
    dataBucket.grantReadWrite(apiFunction, 'tournaments/*');
    // The admin's FUMBBL opt-in (un)subscribes the tournament here (storage.setFumbblSubscription).
    dataBucket.grantReadWrite(apiFunction, 'fumbbl/*');
    // The Lambda signs presigned POSTs for roster images/PDFs (CloudFront + the browser serve
    // them), deletes them with their team, and reads them: to check a PDF was really uploaded
    // before linking it, and to read the roster out of it for the automatic roster check.
    assetsBucket.grantPut(apiFunction, 'roster-images/*');
    assetsBucket.grantDelete(apiFunction, 'roster-images/*');
    assetsBucket.grantRead(apiFunction, 'roster-images/*');
    // Lambdas can write their own logs by default, but not read them back, nor manage a specific
    // named stream — both needed for the match-sheet audit trail (src/matchSheetLog.ts, written
    // to its own dedicated log stream rather than via console.log) and its admin-facing download
    // (handlers/logs.ts). The resource pattern deliberately wildcards the function-name segment
    // instead of referencing `apiFunction.functionName`/`apiFunction.logGroup`: either one would
    // put a reference to the function inside its OWN role's policy, and since the function already
    // has an explicit CloudFormation DependsOn on that policy (standard CDK behaviour, for IAM
    // propagation), that reference closes a circular dependency (Function -> its role's policy ->
    // Function). The only other Lambda (the FUMBBL cron) writes to this same audit trail, so the
    // wildcard is no broader in practice than naming the groups directly.
    apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['logs:FilterLogEvents', 'logs:PutLogEvents', 'logs:CreateLogStream'],
        resources: [`arn:aws:logs:${this.region}:${this.account}:log-group:/aws/lambda/*:*`],
      })
    );

    // --- FUMBBL result tracking: cron Lambda (schedules below) ---
    // Same build output as the API (backend/dist), other entry point (src/fumbblCron.ts). Reads the
    // subscribed tournament list, polls FUMBBL's live games, links/enters results on tournaments.
    const fumbblCronFunction = new lambda.Function(this, 'FumbblCronFunction', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'fumbblCron.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '..', '..', 'backend', 'dist')),
      memorySize: 256,
      timeout: cdk.Duration.minutes(2),
      logRetention: logs.RetentionDays.ONE_MONTH,
      environment: {
        DATA_BUCKET_NAME: dataBucket.bucketName,
        // Results it enters go to the API's match-sheet audit trail, which the admin downloads.
        MATCH_SHEET_LOG_GROUP: `/aws/lambda/${apiFunction.functionName}`,
      },
      architecture: lambda.Architecture.ARM_64,
    });
    dataBucket.grantReadWrite(fumbblCronFunction, 'tournaments/*');
    dataBucket.grantRead(fumbblCronFunction, 'fumbbl/*');
    fumbblCronFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['logs:PutLogEvents', 'logs:CreateLogStream'],
        resources: [`arn:aws:logs:${this.region}:${this.account}:log-group:/aws/lambda/*:*`],
      })
    );
    // Every 5 minutes in the evening (when tournament games are played), every 15 minutes the rest
    // of the day so an afternoon game is still picked up. EventBridge Scheduler (not a plain Rule)
    // because it takes a time zone: "18h-minuit" stays right across daylight-saving changes.
    const fumbblCronTarget = new schedulerTargets.LambdaInvoke(fumbblCronFunction);
    new scheduler.Schedule(this, 'FumbblCronEvening', {
      schedule: scheduler.ScheduleExpression.expression('cron(0/5 18-23 * * ? *)', cdk.TimeZone.EUROPE_PARIS),
      target: fumbblCronTarget,
    });
    new scheduler.Schedule(this, 'FumbblCronDaytime', {
      schedule: scheduler.ScheduleExpression.expression('cron(0/15 0-17 * * ? *)', cdk.TimeZone.EUROPE_PARIS),
      target: fumbblCronTarget,
    });

    const httpApi = new apigwv2.HttpApi(this, 'HttpApi', {
      defaultIntegration: new apigwv2integrations.HttpLambdaIntegration('DefaultIntegration', apiFunction),
    });
    // Light throttle: cheap defense-in-depth against brute-forcing the 4-character team codes.
    // Set directly on the auto-created $default stage (rather than an explicit HttpStage) so the
    // logical id/physical stage name don't change on accounts that already deployed the v1 stack.
    const cfnDefaultStage = httpApi.defaultStage!.node.defaultChild as apigwv2.CfnStage;
    cfnDefaultStage.defaultRouteSettings = {
      throttlingRateLimit: 50,
      throttlingBurstLimit: 100,
    };

    // --- Static frontend hosting ---
    const siteBucket = new s3.Bucket(this, 'SiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const apiOriginDomain = cdk.Fn.select(2, cdk.Fn.split('/', httpApi.apiEndpoint));

    // `v` (the upload timestamp) busts the cache on each new roster image upload.
    const rosterImageCachePolicy = new cloudfront.CachePolicy(this, 'RosterImageCachePolicy', {
      queryStringBehavior: cloudfront.CacheQueryStringBehavior.allowList('v'),
      headerBehavior: cloudfront.CacheHeaderBehavior.none(),
      cookieBehavior: cloudfront.CacheCookieBehavior.none(),
      defaultTtl: cdk.Duration.days(1),
      maxTtl: cdk.Duration.days(7),
      minTtl: cdk.Duration.seconds(0),
    });

    // Angular client-side routing: a page path (/tournaments/x/admin/…) is served index.html, on the
    // site behavior only. Distribution-wide errorResponses did that before, but they also turned
    // every API 403/404 into index.html with a 200 status, so the app showed « Erreur 200 » instead
    // of the API's message.
    const spaRouting = new cloudfront.Function(this, 'SpaRoutingFunction', {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      comment: 'Serve index.html for Angular routes (paths without a static file extension)',
      code: cloudfront.FunctionCode.fromInline(`
function handler(event) {
  var request = event.request;
  var last = request.uri.split('/').pop();
  if (!/\\.(js|mjs|css|map|html|png|jpe?g|gif|webp|svg|ico|json|txt|xml|webmanifest|woff2?|ttf)$/i.test(last)) {
    request.uri = '/index.html';
  }
  return request;
}
`),
    });

    const distribution = new cloudfront.Distribution(this, 'Distribution', {
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      defaultRootObject: 'index.html',
      domainNames: props?.domainName ? [props.domainName] : undefined,
      certificate: props?.certificate,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        functionAssociations: [{ function: spaRouting, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
      },
      additionalBehaviors: {
        '/api/*': {
          origin: new origins.HttpOrigin(apiOriginDomain, {
            protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
          }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        },
        '/roster-images/*': {
          origin: origins.S3BucketOrigin.withOriginAccessControl(assetsBucket),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: rosterImageCachePolicy,
        },
      },
    });

    const frontendBuildDir = path.join(__dirname, '..', '..', 'frontend', 'dist', 'frontend', 'browser');

    // Every build's JS/CSS filenames are content-hashed (new content -> new filename), so they're
    // safe to cache for a long time — they're never mutated at a given URL, only replaced by a
    // differently-named file next build.
    const assetsDeployment = new s3deploy.BucketDeployment(this, 'DeploySite', {
      sources: [s3deploy.Source.asset(frontendBuildDir, { exclude: ['index.html'] })],
      destinationBucket: siteBucket,
      cacheControl: [s3deploy.CacheControl.maxAge(cdk.Duration.days(365)), s3deploy.CacheControl.immutable()],
      // Needs prune: false — see the "index.html gets its own deployment" comment below.
      prune: false,
    });

    // index.html references THIS build's hashed chunk filenames, and old chunks get pruned from
    // the bucket next deploy — so a browser (or an intermediate cache) serving a STALE cached
    // index.html after a deploy would 404 on chunks that no longer exist, which is exactly the
    // black-screen-after-deploy symptom this fixes. index.html must always be revalidated, never
    // served from a stale cache. It needs its own BucketDeployment (one cacheControl applies per
    // deployment) with prune: false on both deployments, since each only tracks the files it
    // itself uploaded — prune: true here would delete the other deployment's files from their
    // shared destination. See the CDK docs' s3-deployment README, "Prune" section.
    const indexDeployment = new s3deploy.BucketDeployment(this, 'DeployIndexHtml', {
      sources: [s3deploy.Source.asset(frontendBuildDir, { exclude: ['*', '!index.html'] })],
      destinationBucket: siteBucket,
      cacheControl: [s3deploy.CacheControl.noCache(), s3deploy.CacheControl.mustRevalidate()],
      prune: false,
      distribution,
      distributionPaths: ['/*'],
    });
    // Belt-and-suspenders: makes sure this build's new chunks are already in the bucket before
    // index.html (which references them) gets published and the CloudFront invalidation fires.
    indexDeployment.node.addDependency(assetsDeployment);

    // The domain was bought via Route53 Domains, which auto-creates a hosted zone for it — point
    // the apex at CloudFront with a native Alias record (handles the apex, unlike a plain CNAME,
    // which DNS doesn't allow at a zone's root) instead of asking for a manual DNS record.
    if (props?.domainName) {
      const hostedZone = route53.HostedZone.fromLookup(this, 'HostedZone', { domainName: props.domainName });
      const target = route53.RecordTarget.fromAlias(new route53targets.CloudFrontTarget(distribution));
      new route53.ARecord(this, 'SiteAliasRecordA', { zone: hostedZone, target });
      new route53.AaaaRecord(this, 'SiteAliasRecordAAAA', { zone: hostedZone, target });
    }

    new cdk.CfnOutput(this, 'SiteUrl', {
      value: `https://${props?.domainName ?? distribution.domainName}`,
    });
    new cdk.CfnOutput(this, 'DistributionDomainName', { value: distribution.domainName });
    new cdk.CfnOutput(this, 'ApiEndpoint', { value: httpApi.apiEndpoint });
    new cdk.CfnOutput(this, 'DataBucketName', { value: dataBucket.bucketName });
    new cdk.CfnOutput(this, 'AssetsBucketName', { value: assetsBucket.bucketName });
  }
}
