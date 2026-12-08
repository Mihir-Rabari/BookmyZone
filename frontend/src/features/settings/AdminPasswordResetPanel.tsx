"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { ApiError, describeError, getApiClient } from "@/lib/api";
import type { AdminPasswordReset } from "@/lib/api/schemas";
import { useSession, useVenueId } from "@/lib/auth/session";

/** Pure form check, exported for tests. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validateAdminReset(userId: string, reason: string): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!UUID.test(userId.trim())) errors.userId = "Enter the administrator's user id (a UUID)";
  if (reason.trim().length < 3) errors.reason = "Enter a reason for the audit log";
  else if (reason.trim().length > 500) errors.reason = "Use at most 500 characters";
  return errors;
}

/**
 * U-13: password reset started by an administrator, used until a verified email provider is configured.
 * The server needs a verified authenticator code (MFA step-up) and records the reason in the audit log.
 */
export function AdminPasswordResetPanel() {
  const { can, session } = useSession();
  const venueId = useVenueId();
  const [userId, setUserId] = useState("");
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState(false);
  const [result, setResult] = useState<AdminPasswordReset | null>(null);
  const errors = validateAdminReset(userId, reason);
  const mfaOk = session?.mfaVerified === true;

  if (!can("config.manage")) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    setError(null);
    setFieldErrors({});
    setResult(null);
    setCopied(false);
    if (Object.keys(errors).length) return;
    setBusy(true);
    try {
      setResult(await getApiClient().auth.adminResetPassword(venueId, { userId: userId.trim(), reason: reason.trim() }));
      setUserId("");
      setReason("");
      setTouched(false);
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors) setFieldErrors(Object.fromEntries(Object.entries(err.fieldErrors).map(([k, v]) => [k, v[0] ?? ""])));
      setError(describeError(err).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader><CardTitle>Reset an administrator password</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={submit} noValidate className="flex flex-col gap-3" aria-label="Reset an administrator password">
          <p className="text-sm text-foreground-muted">
            Use this until a verified email provider is configured. The server sets a temporary password and signs that administrator out everywhere. Hand the password over privately. Needs a verified authenticator code and is recorded in the audit log.
          </p>
          {!mfaOk ? <p role="alert" className="text-sm text-tone-warning-fg">Set up multi-factor authentication for your own account first.</p> : null}
          {error ? <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">{error}</p> : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Administrator user id" error={touched ? errors.userId ?? fieldErrors.userId : fieldErrors.userId} help="The backend has no administrator list yet, so enter the user id." required>
              <Input value={userId} onChange={(e) => setUserId(e.target.value)} autoComplete="off" />
            </FormField>
            <FormField label="Reason" error={touched ? errors.reason ?? fieldErrors.reason : fieldErrors.reason} required>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} />
            </FormField>
          </div>
          <Button icon="key" type="submit" className="self-start" loading={busy} disabled={!mfaOk}>Reset password</Button>
          {result ? (
            <div role="status" className="flex flex-col gap-2 rounded-md border border-tone-success-border bg-tone-success-bg p-3 text-sm text-tone-success-fg">
              <p>
                Temporary password (shown once, it cannot be read again):{" "}
                <code data-testid="temporary-password" className="font-mono font-semibold">{result.temporaryPassword}</code>
              </p>
              <p>{result.sessionsRevoked} active {result.sessionsRevoked === 1 ? "session was" : "sessions were"} signed out.</p>
              <p data-testid="temp-password-expiry">
                Valid until <time dateTime={result.expiresAt} className="font-semibold">{new Date(result.expiresAt).toLocaleString()}</time>.
              </p>
              <p data-testid="temp-password-warning" className="text-tone-warning-fg">
                The administrator must choose their own password at first sign-in. After the expiry time this password stops working and you must issue a new one.
              </p>
              <Button icon="key" type="button" variant="secondary" size="sm" className="self-start" onClick={() => void navigator.clipboard?.writeText(result.temporaryPassword).then(() => setCopied(true), () => setCopied(false))}>
                {copied ? "Copied" : "Copy password"}
              </Button>
            </div>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}
