import {
  CAMERA_RESOLUTION_DIMENSIONS,
  CAMERA_ZOOM_DEFAULT,
  CAMERA_ZOOM_MAX,
  isWebcamCameraAdapter,
  type CameraAdapterKind,
  type CameraConfig,
  type CameraDevice,
  type CameraResolution,
  type CameraStatus,
} from '@grace-booth/shared';
import {
  ArrowsClockwise,
  Camera,
  CheckCircle,
  VideoCamera,
  WarningCircle,
  X,
} from '@grace-booth/ui';
import { useEffect, useId, useMemo, useState } from 'react';

import {
  Alert,
  Button,
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  Field,
  FieldDescription,
  FieldLabel,
  Fieldset,
  FieldsetLegend,
  Radio,
  RadioGroup,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@grace-booth/ui';
import {
  enumerateVideoDevices,
  useCameraStream,
  type CameraStream,
} from '../hooks/useCameraStream';
import { useNikonLivePreview } from '../hooks/useNikonLivePreview';

type CameraSetupModalProps = {
  isOpen: boolean;
  onClose: () => void;
  onCameraSaved?: (config: CameraConfig) => void;
};

const CAMERA_FAILURES: Record<
  NonNullable<CameraStream['error']>,
  { problem: string; remedy: string }
> = {
  'permission-denied': {
    problem: 'Camera permission was denied.',
    remedy: 'Allow camera access in Windows and reopen Camera Settings.',
  },
  'device-missing': {
    problem: 'The selected camera is not connected.',
    remedy: 'Choose the camera again in Camera device, then Apply & Save.',
  },
  unavailable: {
    problem: 'The camera is unavailable or in use by another app.',
    remedy: 'Close other camera apps or reconnect the USB camera.',
  },
};

const RESOLUTION_ITEMS = [
  { label: '720p (1280 × 720), virtual cameras and testing', value: '720p' as const },
  { label: '1080p (1920 × 1080), production quality', value: '1080p' as const },
];

type CameraSourceOption = {
  value: Exclude<CameraAdapterKind, 'internal_webcam'>;
  icon: typeof VideoCamera;
  title: string;
  description: string;
};

const CAMERA_SOURCE_OPTIONS: readonly CameraSourceOption[] = [
  {
    value: 'webcam',
    icon: VideoCamera,
    title: 'Laptop / USB Webcam',
    description: 'Internal camera or standard UVC device',
  },
  {
    value: 'nikon',
    icon: Camera,
    title: 'Nikon DSLR (USB)',
    description: 'Single 8-pin USB cable, live view and 24 MP shutter',
  },
  {
    value: 'sony',
    icon: Camera,
    title: 'Sony A7 Tethered',
    description: 'Tethering unavailable · See USB webcam setup',
  },
  {
    value: 'mock',
    icon: ArrowsClockwise,
    title: 'Mock Hardware',
    description: 'Simulated capture for testing',
  },
];

export function CameraSetupModal({ isOpen, onClose, onCameraSaved }: CameraSetupModalProps) {
  const [selectedAdapter, setSelectedAdapter] = useState<CameraAdapterKind>('webcam');
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [selectedResolution, setSelectedResolution] = useState<CameraResolution>('1080p');
  const [zoomPercent, setZoomPercent] = useState(CAMERA_ZOOM_DEFAULT);
  const zoomInputId = useId();
  const [alwaysActive, setAlwaysActive] = useState(false);
  const [videoDevices, setVideoDevices] = useState<CameraDevice[]>([]);
  const [cameraStatus, setCameraStatus] = useState<CameraStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [configurationLoaded, setConfigurationLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const webcamSelected = isWebcamCameraAdapter(selectedAdapter);
  const nikonSelected = selectedAdapter === 'nikon';
  const webcamPreviewEnabled = isOpen && configurationLoaded && webcamSelected;
  const nikonPreviewEnabled = isOpen && configurationLoaded && nikonSelected;
  const cameraStream = useCameraStream(webcamPreviewEnabled, selectedDeviceId, selectedResolution);
  const nikonPreview = useNikonLivePreview(nikonPreviewEnabled);
  const cameraFailure = cameraStream.error ? CAMERA_FAILURES[cameraStream.error] : null;
  const deviceItems = useMemo(() => {
    const items: { label: string; value: string }[] = [
      { label: 'Default system webcam', value: '' },
    ];
    let foundSelected = !selectedDeviceId;
    for (const device of videoDevices) {
      if (device.deviceId === selectedDeviceId) {
        foundSelected = true;
      }
      items.push({
        label: device.label.length > 0 ? device.label : `Camera (${device.deviceId.slice(0, 8)})`,
        value: device.deviceId,
      });
    }
    if (!foundSelected && selectedDeviceId) {
      items.push({
        label: `Camera (${selectedDeviceId.slice(0, 8)})`,
        value: selectedDeviceId,
      });
    }
    return items;
  }, [selectedDeviceId, videoDevices]);

  useEffect(() => {
    if (cameraStream.ready) {
      void enumerateVideoDevices().then((devices) => {
        if (devices.length > 0) {
          setVideoDevices(devices);
        }
      });
    }
  }, [cameraStream.ready]);

  const loadCameras = async () => {
    if (typeof window === 'undefined' || !window.graceBooth) return;
    setLoading(true);
    setError(null);
    try {
      const [configResult, devices] = await Promise.all([
        window.graceBooth.booth.getCameras(),
        enumerateVideoDevices(),
      ]);
      setVideoDevices(devices);
      if (configResult.ok) {
        setSelectedAdapter(configResult.data.adapter);
        setSelectedDeviceId(configResult.data.deviceId);
        setSelectedResolution(configResult.data.resolution);
        setZoomPercent(configResult.data.zoomPercent);
        setAlwaysActive(configResult.data.alwaysActive);
        setCameraStatus(configResult.data.status);
      }
    } catch {
      setError('Could not query connected camera devices.');
    } finally {
      setLoading(false);
      setConfigurationLoaded(true);
    }
  };

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setConfigurationLoaded(false);
    void loadCameras();
    setSuccessMessage(null);
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSave = async () => {
    if (!window.graceBooth || selectedAdapter === 'sony') return;
    setSaving(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const result = await window.graceBooth.booth.setCamera({
        adapter: selectedAdapter,
        deviceId: selectedDeviceId,
        resolution: selectedResolution,
        zoomPercent,
        alwaysActive,
      });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      setCameraStatus(result.data.status);
      setSuccessMessage('Camera configuration saved successfully.');
      onCameraSaved?.(result.data);
      setTimeout(() => {
        onClose();
      }, 700);
    } catch {
      setError('Failed to apply camera settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog onOpenChange={(open) => !open && !saving && onClose()} open={isOpen}>
      <DialogPopup
        className="camera-setup-dialog"
        maxWidthClass="max-w-5xl"
        showCloseButton={false}
      >
        <DialogHeader className="camera-setup-dialog__header">
          <DialogTitle>Camera configuration</DialogTitle>
          <DialogDescription className="camera-setup-dialog__subtitle">
            Choose a source and check the preview before saving.
          </DialogDescription>
          <DialogClose
            disabled={saving}
            render={
              <Button
                aria-label="Close"
                className="camera-setup-dialog__close"
                size="icon"
                type="button"
                variant="ghost"
              />
            }
          >
            <X aria-hidden="true" weight="bold" />
          </DialogClose>
        </DialogHeader>

        <DialogPanel className="camera-setup-dialog__content">
          <Fieldset className="camera-adapter-selector">
            <FieldsetLegend>Camera source</FieldsetLegend>
            <RadioGroup
              aria-label="Camera source"
              className="camera-source-grid"
              onValueChange={(value) => setSelectedAdapter(value as CameraAdapterKind)}
              value={selectedAdapter === 'internal_webcam' ? 'webcam' : selectedAdapter}
            >
              {CAMERA_SOURCE_OPTIONS.map((option) => {
                const Icon = option.icon;
                const active =
                  option.value === 'webcam'
                    ? selectedAdapter === 'webcam' || selectedAdapter === 'internal_webcam'
                    : selectedAdapter === option.value;
                return (
                  <label
                    className={`camera-source-card${active ? ' camera-source-card--active' : ''}`}
                    key={option.value}
                  >
                    <Radio
                      aria-label={
                        option.value === 'sony'
                          ? option.title + ' · Tethering unavailable'
                          : option.title
                      }
                      className="sr-only"
                      value={option.value}
                    />
                    <Icon aria-hidden="true" size={20} weight="bold" />
                    <span className="camera-source-card__text">
                      <span className="camera-source-card__title">{option.title}</span>
                      <span className="camera-source-card__desc">{option.description}</span>
                    </span>
                    {active && <CheckCircle className="camera-source-check" aria-hidden="true" />}
                  </label>
                );
              })}
            </RadioGroup>
          </Fieldset>

          <div className="camera-source-settings">
            {nikonSelected && (
              <div className="camera-webcam-section">
                <Alert className="camera-info-card camera-nikon-banner">
                  <div className="toggle-row">
                    <div className="camera-info-card__badge">
                      {cameraStatus?.adapter === 'nikon' && cameraStatus.state === 'ready' ? (
                        <CheckCircle size={20} weight="bold" />
                      ) : (
                        <WarningCircle size={20} weight="bold" />
                      )}
                      <span>
                        {cameraStatus?.adapter === 'nikon'
                          ? cameraStatus.state === 'ready'
                            ? 'Nikon USB shutter ready'
                            : 'Nikon USB camera not connected'
                          : 'Nikon DSLR over single 8-pin USB cable'}
                      </span>
                    </div>
                    <Button
                      title="Refresh Nikon USB status"
                      aria-label="Refresh Nikon USB status"
                      onClick={() => void loadCameras()}
                      disabled={loading}
                      size="icon"
                      type="button"
                      variant="ghost"
                    >
                      <ArrowsClockwise className={loading ? 'spin' : ''} size={18} weight="bold" />
                    </Button>
                  </div>
                  <p>
                    {cameraStatus?.adapter === 'nikon'
                      ? cameraStatus.operatorMessage
                      : 'Connect only the 8-pin USB cable and set the camera dial to M, A, S, or P. Unplug any HDMI cable from the camera.'}
                  </p>
                </Alert>

                <div className="camera-preview-container">
                  <div className="camera-preview-box">
                    {nikonPreview.frameUrl ? (
                      <img
                        className="camera-preview-video"
                        src={nikonPreview.frameUrl}
                        alt="Nikon USB live preview"
                      />
                    ) : null}
                    <div
                      className="camera-preview-box__crosshair camera-preview-box__crosshair--tl"
                      aria-hidden="true"
                    >
                      +
                    </div>
                    <div
                      className="camera-preview-box__crosshair camera-preview-box__crosshair--tr"
                      aria-hidden="true"
                    >
                      +
                    </div>
                    <div
                      className="camera-preview-box__crosshair camera-preview-box__crosshair--bl"
                      aria-hidden="true"
                    >
                      +
                    </div>
                    <div
                      className="camera-preview-box__crosshair camera-preview-box__crosshair--br"
                      aria-hidden="true"
                    >
                      +
                    </div>
                    {!nikonPreview.ready && (
                      <div className="camera-preview-overlay">
                        <span>Starting Nikon USB Live View…</span>
                      </div>
                    )}
                  </div>
                  <div
                    className={`camera-preview-caption camera-preview-caption--${nikonPreview.ready ? 'ready' : 'initializing'}`}
                    role="status"
                    aria-live="polite"
                  >
                    <span>
                      Live preview:{' '}
                      <strong>
                        {nikonPreview.resolution
                          ? `${nikonPreview.resolution.width} × ${nikonPreview.resolution.height}`
                          : 'Waiting for Nikon'}
                      </strong>
                    </span>
                    <span>
                      Still capture: <strong>Full sensor JPEG over USB</strong>
                    </span>
                    <span>
                      {nikonPreview.ready
                        ? 'USB Live View connected.'
                        : 'Starting Nikon Live View stream…'}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {webcamSelected && (
              <div className="camera-webcam-section camera-webcam-controls">
                <div className="camera-preview-container">
                  <div className="camera-preview-box">
                    <video
                      ref={cameraStream.videoRef}
                      autoPlay
                      playsInline
                      muted
                      className="camera-preview-video"
                      style={{ scale: zoomPercent / 100 }}
                    />
                    <div
                      className="camera-preview-box__crosshair camera-preview-box__crosshair--tl"
                      aria-hidden="true"
                    >
                      +
                    </div>
                    <div
                      className="camera-preview-box__crosshair camera-preview-box__crosshair--tr"
                      aria-hidden="true"
                    >
                      +
                    </div>
                    <div
                      className="camera-preview-box__crosshair camera-preview-box__crosshair--bl"
                      aria-hidden="true"
                    >
                      +
                    </div>
                    <div
                      className="camera-preview-box__crosshair camera-preview-box__crosshair--br"
                      aria-hidden="true"
                    >
                      +
                    </div>
                    {cameraStream.acquisitionState === 'initializing' && (
                      <div className="camera-preview-overlay">
                        <span>Preparing USB Streaming preview…</span>
                      </div>
                    )}
                    {cameraFailure && (
                      <div
                        className="camera-preview-overlay camera-preview-overlay--warning"
                        role="alert"
                      >
                        <WarningCircle size={24} weight="bold" />
                        <span>{cameraFailure.problem}</span>
                      </div>
                    )}
                  </div>
                  <div
                    className={`camera-preview-caption camera-preview-caption--${cameraStream.acquisitionState}`}
                    role={cameraFailure ? 'alert' : 'status'}
                    aria-live="polite"
                  >
                    <span>
                      Actual:{' '}
                      <strong>
                        {cameraStream.resolution
                          ? `${cameraStream.resolution.width} × ${cameraStream.resolution.height}`
                          : 'Waiting for camera'}
                      </strong>
                    </span>
                    <span>
                      Requested:{' '}
                      <strong>
                        {CAMERA_RESOLUTION_DIMENSIONS[selectedResolution].width} ×{' '}
                        {CAMERA_RESOLUTION_DIMENSIONS[selectedResolution].height}
                      </strong>
                    </span>
                    <span>
                      {cameraFailure
                        ? cameraFailure.remedy
                        : cameraStream.acquisitionState === 'ready'
                          ? 'Live preview connected.'
                          : 'Negotiating the selected camera mode.'}
                    </span>
                  </div>
                </div>
                <div className="camera-preferences">
                  <div className="camera-select-grid">
                    <Field className="camera-device-select-row">
                      <FieldLabel>Camera device</FieldLabel>
                      <div className="select-with-refresh">
                        <Select
                          items={deviceItems}
                          value={selectedDeviceId ?? ''}
                          onValueChange={(value) => setSelectedDeviceId(value ?? null)}
                        >
                          <SelectTrigger aria-label="Camera device">
                            <SelectValue placeholder="Default system webcam" />
                          </SelectTrigger>
                          <SelectPopup positionerProps={{ alignItemWithTrigger: false }}>
                            {deviceItems.map((item) => (
                              <SelectItem
                                key={item.value ? item.value : 'default'}
                                value={item.value}
                              >
                                {item.label}
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                        <Button
                          title="Refresh camera devices"
                          aria-label="Refresh camera devices"
                          onClick={() => void loadCameras()}
                          disabled={loading}
                          size="icon"
                          type="button"
                          variant="ghost"
                        >
                          <ArrowsClockwise
                            className={loading ? 'spin' : ''}
                            size={18}
                            weight="bold"
                          />
                        </Button>
                      </div>
                    </Field>

                    <Field className="camera-device-select-row">
                      <FieldLabel>Capture resolution</FieldLabel>
                      <Select
                        items={RESOLUTION_ITEMS}
                        value={selectedResolution}
                        onValueChange={(value) => value !== null && setSelectedResolution(value)}
                      >
                        <SelectTrigger aria-label="Capture resolution">
                          <SelectValue placeholder="Select resolution" />
                        </SelectTrigger>
                        <SelectPopup positionerProps={{ alignItemWithTrigger: false }}>
                          {RESOLUTION_ITEMS.map((item) => (
                            <SelectItem key={item.value} value={item.value}>
                              {item.label}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </Field>
                  </div>

                  <Field className="camera-device-select-row">
                    <div className="toggle-row">
                      <FieldLabel htmlFor={zoomInputId}>Camera zoom</FieldLabel>
                      <span aria-hidden="true">{zoomPercent}%</span>
                    </div>
                    <input
                      id={zoomInputId}
                      className="camera-zoom-slider"
                      type="range"
                      min={CAMERA_ZOOM_DEFAULT}
                      max={CAMERA_ZOOM_MAX}
                      value={zoomPercent}
                      aria-valuetext={`${zoomPercent}%`}
                      aria-describedby={`${zoomInputId}-description`}
                      onChange={(event) => setZoomPercent(event.currentTarget.valueAsNumber)}
                    />
                    <FieldDescription id={`${zoomInputId}-description`}>
                      Crop in from the center to reduce black borders in new photos.
                    </FieldDescription>
                  </Field>

                  <Field className="camera-device-select-row">
                    <div className="toggle-row">
                      <div>
                        <FieldLabel>Keep webcam always active</FieldLabel>
                        <FieldDescription>
                          Keeps the webcam warm invisibly throughout the guest flow for faster
                          captures.
                        </FieldDescription>
                      </div>
                      <Switch checked={alwaysActive} onCheckedChange={setAlwaysActive} />
                    </div>
                  </Field>
                </div>
              </div>
            )}

            {selectedAdapter === 'sony' && (
              <Alert className="camera-info-card">
                <div className="camera-info-card__badge">
                  <WarningCircle size={20} weight="bold" />
                  <span>Sony PC Remote adapter unavailable</span>
                </div>
                <p>Use the Sony ILCE-7M4 as a standard webcam instead:</p>
                <ul className="camera-info-card__list">
                  <li>
                    Select <strong>Laptop / USB Webcam</strong> above.
                  </li>
                  <li>
                    Set the camera to <strong>1080p USB Streaming</strong>, not PC Remote.
                  </li>
                  <li>Use a USB 3 / SuperSpeed connection and select the Sony UVC device.</li>
                </ul>
                {cameraStatus && (
                  <div className="camera-status-pill">
                    Status: <strong>{cameraStatus.state}</strong> ({cameraStatus.operatorMessage})
                  </div>
                )}
              </Alert>
            )}

            {selectedAdapter === 'mock' && (
              <Alert className="camera-info-card">
                <div className="camera-info-card__badge">
                  <ArrowsClockwise size={20} weight="bold" />
                  <span>Mock camera emulator</span>
                </div>
                <p>
                  Uses sample photos for each shot in the active frame. Switch back to a live camera
                  before your event.
                </p>
              </Alert>
            )}

            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}

            {successMessage && (
              <div className="form-success" role="status">
                <CheckCircle size={18} weight="bold" />
                <span>{successMessage}</span>
              </div>
            )}
          </div>
        </DialogPanel>

        <DialogFooter className="camera-setup-dialog__actions">
          <DialogClose disabled={saving} render={<Button type="button" variant="secondary" />}>
            Cancel
          </DialogClose>
          <Button
            loading={saving}
            onClick={handleSave}
            disabled={loading || selectedAdapter === 'sony'}
          >
            Apply &amp; Save
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
