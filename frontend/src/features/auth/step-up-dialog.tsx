"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { ApiError, describeError, getApiClient } from "@/lib/api";
import { setStepUpHandler } from "@/lib/auth/step-up";

/**
 * Asks for a fresh authenticator code when a sensitive action needs one, then lets the interrupted request carry on.
 * Mounted once inside the signed-in shell, so the screen behind it (and whatever is typed there) stays exactly as it was.
 */
export function StepUpDialog() {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const settle = useRef<((ok: boolean) => void) | null>(null);

  useEffect(
    () =>
      setStepUpHandler(
        () =>
          new Promise<boolean>((resolve) => {
            settle.current = resolve;
            setCode("");
            setError(null);
            setOpen(true);
          }),
      ),
    [],
  );

  const finish = useCallback((ok: boolean) => {
    setOpen(false);
    settle.current?.(ok);
    settle.current = null;
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the 6 digit code.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await getApiClient().auth.verifyMfa({ code });
      finish(true);
    } catch (err) {
      if (err instanceof ApiError && err.code === "INVALID_CODE") setError("That code is not correct. Use the current code from your authenticator app.");
      else setError(describeError(err).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => (!o ? finish(false) : undefined)}>
      <DialogContent title="Confirm it is you" description="This action needs a fresh authenticator code. Your changes are kept and will continue right after.">
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          {error ? (
            <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">
              {error}
            </p>
          ) : null}
          <FormField label="Authentication code" help="The 6 digit code from your authenticator app." required>
            <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(ev) => setCode(ev.target.value.replace(/\D/g, ""))} autoFocus />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button icon="close" type="button" variant="secondary" onClick={() => finish(false)}>
              Cancel
            </Button>
            <Button icon="shield" type="submit" loading={busy}>
              Verify and continue
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
