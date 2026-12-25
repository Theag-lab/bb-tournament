import { HttpErrorResponse } from '@angular/common/http';

export function extractErrorMessage(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const message = (err.error as { error?: { message?: string } } | null)?.error?.message;
    if (message) return message;
    if (err.status === 0) return 'Impossible de contacter le serveur. Vérifiez votre connexion.';
    // A 200 "error" is a response that isn't the API's JSON (e.g. a page served in its place).
    if (err.status === 200) return 'Réponse inattendue du serveur : rechargez la page et réessayez.';
    if (err.status === 401) return 'Accès refusé : lien ou mot de passe invalide.';
    if (err.status === 403) return 'Action refusée par le serveur.';
    if (err.status === 404) return 'Introuvable : la page ou l’élément a peut-être été supprimé.';
    if (err.status === 409) return 'Conflit : les données ont changé entre-temps, rechargez la page.';
    if (err.status >= 500) return 'Erreur du serveur, réessayez dans un instant.';
    return `Erreur ${err.status}`;
  }
  return 'Une erreur inattendue est survenue';
}

/** The backend's machine-readable error code and details (see AppError), when the error carries them. */
export function extractErrorBody(err: unknown): { code: string | null; details: Record<string, unknown> } {
  const error = err instanceof HttpErrorResponse ? (err.error as { error?: { code?: string; details?: Record<string, unknown> } } | null)?.error : null;
  return { code: error?.code ?? null, details: error?.details ?? {} };
}
