import { Injectable, signal } from '@angular/core';

export type Theme = 'dark' | 'light';

const STORAGE_KEY = 'bb-theme';

/** Dark by default; the light theme is opt-in from the header and remembered on this device. */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly theme = signal<Theme>(document.documentElement.dataset['theme'] === 'light' ? 'light' : 'dark');

  toggle(): void {
    this.set(this.theme() === 'light' ? 'dark' : 'light');
  }

  set(theme: Theme): void {
    this.theme.set(theme);
    if (theme === 'light') document.documentElement.dataset['theme'] = 'light';
    else delete document.documentElement.dataset['theme'];
    try {
      if (theme === 'light') localStorage.setItem(STORAGE_KEY, 'light');
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      // storage blocked (private mode…): the theme still applies for this visit
    }
  }
}
