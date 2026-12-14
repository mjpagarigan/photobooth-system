import { Button } from '@grace-booth/ui';
import { useState, type ImgHTMLAttributes, type ReactNode } from 'react';

type RetryImageProps = ImgHTMLAttributes<HTMLImageElement> & {
  src: string;
  alt: string;
  fallback?: ReactNode;
  hint?: ReactNode;
  isQr?: boolean;
};

export function RetryImage({ fallback, hint, isQr, ...props }: RetryImageProps) {
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === props.src) {
    return (
      fallback ?? (
        <div className="media-retry">
          <span role="alert">{isQr ? 'QR code unavailable' : 'Preview unavailable'}</span>
          <Button type="button" onClick={() => setFailed(null)}>
            Try again
          </Button>
        </div>
      )
    );
  }
  return (
    <>
      <img {...props} key={props.src} onError={() => setFailed(props.src)} />
      {hint}
    </>
  );
}
