import { Button } from '@grace-booth/ui';
import { useState } from 'react';

type ImageState = 'loading' | 'ready' | 'failed';

export function useDeliveryImage(src: string, alt: string) {
  const [result, setResult] = useState<{ src: string; state: ImageState } | null>(null);
  const state = result?.src === src ? result.state : 'loading';
  const image =
    state === 'failed' ? (
      <div className="media-retry">
        <span role="alert">QR code unavailable</span>
        <Button type="button" onClick={() => setResult(null)}>
          Retry code
        </Button>
        <small>Still stuck? Ask an operator for help.</small>
      </div>
    ) : (
      <img
        key={src}
        src={src}
        alt={alt}
        draggable="false"
        onLoad={() => setResult({ src, state: 'ready' })}
        onError={() => setResult({ src, state: 'failed' })}
      />
    );
  return { state, image };
}
