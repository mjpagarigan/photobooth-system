import {
  Button,
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  Eye,
  EyeSlash,
  Field,
  FieldDescription,
  FieldLabel,
  Form,
  Input,
  X,
  type DialogTone,
} from '@grace-booth/ui';
import { useId, useRef, useState } from 'react';

type PasscodeDialogProps = {
  busy?: boolean;
  dismissible?: boolean;
  error?: string | null;
  mode: 'login' | 'bootstrap' | 'restart';
  onCancel: () => void;
  onClearError?: () => void;
  onSubmit: (passcode: string) => void;
  tone?: DialogTone;
};

const MIN_PASSCODE_LENGTH = 8;

export function PasscodeDialog({
  busy = false,
  dismissible = true,
  error,
  mode,
  onCancel,
  onClearError,
  onSubmit,
  tone = 'light',
}: PasscodeDialogProps) {
  const [passcode, setPasscode] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const errorId = useId();
  const openerRef = useRef<HTMLElement | null>(
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  );
  const isBootstrap = mode === 'bootstrap';

  const title = isBootstrap
    ? 'Create operator passcode'
    : mode === 'restart'
      ? 'Operator restart'
      : 'Operator access';

  const description = isBootstrap
    ? 'Create a shared passcode with at least 8 characters.'
    : mode === 'restart'
      ? 'Enter the operator passcode to restart this session.'
      : 'Enter the shared operator passcode to continue.';

  const submitLabel = isBootstrap
    ? 'Save passcode'
    : mode === 'restart'
      ? 'Restart session'
      : 'Unlock';

  const submit = (event?: React.SyntheticEvent) => {
    event?.preventDefault();
    setLocalError(null);

    if (passcode.length < MIN_PASSCODE_LENGTH) {
      setLocalError('Passcode must contain at least 8 characters.');
      return;
    }

    if (isBootstrap && passcode !== confirmation) {
      setLocalError('Passcodes do not match.');
      return;
    }

    onSubmit(passcode);
  };

  const displayedError = localError ?? error;

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open && dismissible && !busy) onCancel();
      }}
      open
    >
      <DialogPopup
        className={`passcode-dialog${isBootstrap ? ' passcode-dialog--bootstrap' : ''}`}
        finalFocus={() => openerRef.current}
        maxWidthClass="max-w-lg"
        showCloseButton={false}
        tone={tone}
      >
        <DialogHeader
          className={`passcode-dialog__header${dismissible ? '' : ' passcode-dialog__header--locked'}`}
        >
          {dismissible ? (
            <DialogClose
              disabled={busy}
              render={
                <Button
                  aria-label="Close"
                  className="passcode-dialog__close"
                  size="icon"
                  type="button"
                  variant="ghost"
                />
              }
            >
              <X aria-hidden="true" size={16} weight="bold" />
            </DialogClose>
          ) : null}
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <Form className="contents" noValidate onSubmit={submit}>
          <DialogPanel className="passcode-dialog__form">
            {displayedError ? (
              <div className="form-error passcode-dialog__error" id={errorId} role="alert">
                {displayedError}
              </div>
            ) : null}
            <Field className="passcode-field" name="passcode">
              <FieldLabel className={isBootstrap ? 'passcode-field__label' : 'sr-only'}>
                Passcode
              </FieldLabel>
              <div className="password-field">
                <Input
                  aria-describedby={displayedError ? errorId : undefined}
                  aria-invalid={Boolean(displayedError)}
                  autoComplete={isBootstrap ? 'new-password' : 'current-password'}
                  autoFocus
                  id="operator-passcode"
                  maxLength={64}
                  minLength={MIN_PASSCODE_LENGTH}
                  onChange={(event) => {
                    setPasscode(event.target.value);
                    if (localError) setLocalError(null);
                    onClearError?.();
                  }}
                  placeholder={isBootstrap ? 'Enter at least 8 characters' : 'Enter passcode'}
                  required
                  type={showPasscode ? 'text' : 'password'}
                  value={passcode}
                />
                <Button
                  aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                  className="password-field__toggle"
                  onClick={() => setShowPasscode((visible) => !visible)}
                  size="icon"
                  type="button"
                  variant="ghost"
                >
                  {showPasscode ? (
                    <EyeSlash aria-hidden="true" size={18} weight="bold" />
                  ) : (
                    <Eye aria-hidden="true" size={18} weight="bold" />
                  )}
                </Button>
              </div>
              <FieldDescription className="passcode-field__hint">
                Use at least {MIN_PASSCODE_LENGTH} characters.
              </FieldDescription>
            </Field>
            {isBootstrap ? (
              <Field className="passcode-field" name="confirmation">
                <FieldLabel className="passcode-field__label">Confirm passcode</FieldLabel>
                <div className="password-field">
                  <Input
                    aria-describedby={displayedError ? errorId : undefined}
                    aria-invalid={Boolean(displayedError)}
                    autoComplete="new-password"
                    id="operator-passcode-confirmation"
                    maxLength={64}
                    minLength={MIN_PASSCODE_LENGTH}
                    onChange={(event) => {
                      setConfirmation(event.target.value);
                      if (localError) setLocalError(null);
                      onClearError?.();
                    }}
                    placeholder="Re-enter passcode"
                    required
                    type={showPasscode ? 'text' : 'password'}
                    value={confirmation}
                  />
                </div>
              </Field>
            ) : null}
          </DialogPanel>
          <DialogFooter className="passcode-dialog__actions">
            <Button className="passcode-dialog__submit" loading={busy} type="submit" wide>
              {submitLabel}
            </Button>
            {mode === 'restart' && dismissible ? (
              <DialogClose
                disabled={busy}
                render={
                  <Button className="passcode-dialog__cancel" type="button" variant="ghost" wide />
                }
              >
                Cancel
              </DialogClose>
            ) : null}
          </DialogFooter>
        </Form>
      </DialogPopup>
    </Dialog>
  );
}
