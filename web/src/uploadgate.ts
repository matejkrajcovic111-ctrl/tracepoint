// Photo uploads hold back while scans are being sent or converted: both write the same disk, and together they
// kept it at 100 % (the conversion slowed to a crawl). Type-only imports: tested with node --test.
import type { ScanStatus } from './api';
import type { UploadState } from './uploads';

/** True while a scan (not photos) is being uploaded or saved, or a scan of the project waits for or runs its conversion. */
export function diskBusy(uploads: { state: UploadState; photos?: boolean }[], scans: { status: ScanStatus }[]): boolean {
  if (uploads.some((u) => !u.photos && (u.state === 'uploading' || u.state === 'saving'))) return true;
  return scans.some((s) => s.status === 'queued' || s.status === 'converting');
}
