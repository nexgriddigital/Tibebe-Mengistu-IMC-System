import {
  StaticHttpError,
  getStaticDownloadFile,
  handleStaticApiRequest,
} from './staticBackend.ts';

type BackendMode = 'unknown' | 'express' | 'static';

let inMemoryToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;
let backendMode: BackendMode = 'unknown';

export function isStaticModeActive(): boolean {
  return backendMode === 'static';
}

export function resetBackendModeForTests(): void {
  backendMode = 'unknown';
  inMemoryToken = null;
}

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export function getApiBaseUrl(): string {
  const configured =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL
      ? String(import.meta.env.VITE_API_BASE_URL).trim()
      : '';
  return configured.replace(/\/+$/, '');
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const base = getApiBaseUrl();
  if (!base) {
    return path;
  }
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function runStaticRequest<T>(path: string, options: RequestInit): Promise<T> {
  const headers = new Headers(options.headers);
  if (inMemoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  try {
    return await handleStaticApiRequest<T>(path, { ...options, headers });
  } catch (err) {
    if (err instanceof StaticHttpError) {
      if (err.status === 401 && inMemoryToken && !path.includes('/auth/login') && unauthorizedHandler) {
        unauthorizedHandler();
      }
      throw new ApiError(err.message, err.status);
    }
    throw new ApiError(err instanceof Error ? err.message : 'Static request failed.', 500);
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  if (backendMode === 'static') {
    return runStaticRequest<T>(path, options);
  }

  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const canEngageStaticFallback =
    backendMode === 'unknown' && !getApiBaseUrl() && path === '/api/auth/status';

  let res: Response;
  try {
    res = await fetch(resolveApiUrl(path), {
      ...options,
      headers,
    });
  } catch {
    if (canEngageStaticFallback) {
      backendMode = 'static';
      return runStaticRequest<T>(path, options);
    }
    throw new ApiError(
      'Unable to reach the authentication and database server. Verify the backend server is running or configure VITE_API_BASE_URL.',
      0
    );
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    if (canEngageStaticFallback && (!contentType.includes('application/json') || res.status === 404 || res.status === 405)) {
      backendMode = 'static';
      return runStaticRequest<T>(path, options);
    }
    let message = `Request failed (${res.status})`;
    if (contentType.includes('application/json')) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      if (errBody.error) message = errBody.error;
    } else if (res.status === 404 || res.status === 405) {
      message =
        'Backend API endpoint not found on this static host. Deploy the Node/Express server or set VITE_API_BASE_URL.';
    }
    if (res.status === 401 && inMemoryToken && !path.includes('/auth/login') && unauthorizedHandler) {
      unauthorizedHandler();
    }
    throw new ApiError(message, res.status);
  }

  if (contentType.includes('application/json')) {
    if (path === '/api/auth/status' && backendMode === 'unknown') {
      backendMode = 'express';
    }
    return (await res.json()) as T;
  }
  if (path.startsWith('/api/') && contentType.includes('text/html')) {
    if (canEngageStaticFallback) {
      backendMode = 'static';
      return runStaticRequest<T>(path, options);
    }
    throw new ApiError(
      'Received an HTML response instead of the backend API JSON. Check VITE_API_BASE_URL configuration.',
      502
    );
  }
  return (await res.text()) as unknown as T;
}

export async function downloadAuthenticatedFile(path: string, fallbackName: string): Promise<void> {
  if (backendMode === 'static') {
    const headers = new Headers();
    if (inMemoryToken) {
      headers.set('Authorization', `Bearer ${inMemoryToken}`);
    }
    try {
      const file = await getStaticDownloadFile(path, { headers });
      const blob = new Blob([file.content], { type: file.mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.fileName || fallbackName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      return;
    } catch (err) {
      if (err instanceof StaticHttpError) {
        throw new ApiError(err.message, err.status);
      }
      throw new ApiError('Failed to download export.', 500);
    }
  }

  const headers = new Headers();
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  const res = await fetch(resolveApiUrl(path), { headers });
  if (!res.ok) {
    throw new ApiError('Failed to download export.', res.status);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function readFileAsDataUrl(file: File): Promise<{
  fileName: string;
  fileType: string;
  dataUrl: string;
}> {
  return new Promise((resolve, reject) => {
    if (file.size > 2 * 1024 * 1024) {
      reject(new Error('File size must be 2MB or smaller.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      resolve({
        fileName: file.name,
        fileType: file.type || 'application/octet-stream',
        dataUrl: String(reader.result || ''),
      });
    };
    reader.onerror = () => reject(new Error('Unable to read selected file.'));
    reader.readAsDataURL(file);
  });
}
