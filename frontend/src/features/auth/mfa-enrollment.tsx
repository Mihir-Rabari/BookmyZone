"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Icon } from "@/design-system/icons";
import { ApiError, describeError, getApiClient } from "@/lib/api";
import { useSession } from "@/lib/auth/session";
import { queryKeys } from "@/lib/query/keys";

const passwordSchema = z.object({ password: z.string().min(1, "Enter your password") });
type PasswordValues = z.infer<typeof passwordSchema>;
const codeSchema = z.object({ code: z.string().regex(/^\d{6}$/, "Enter the 6 digit code") });
type CodeValues = z.infer<typeof codeSchema>;

/** The shared secret inside an otpauth:// URI, for people who cannot scan. */
export function secretOf(uri: string): string {
  try {
    return new URL(uri).searchParams.get("secret") ?? "";
  } catch {
    return "";
  }
}

type View =
  | { step: "idle" }
  | { step: "password"; action: "enable" | "show" | "disable" }
  | { step: "scan"; uri: string; backupCodes: string[] };

/**
 * Authenticator app (TOTP) enrollment against the Better Auth two-factor endpoints:
 * enable (password) -> scan QR -> verify code -> save backup codes; also re-show the QR and disable.
 * The QR is rendered in the browser from the provisioning URI. The secret never leaves the page.
 */
export function MfaEnrollment({ onEnrolled }: { onEnrolled?: () => void } = {}) {
  const { session } = useSession();
  const qc = useQueryClient();
  const enabled = session?.mfaVerified === true;
  const [view, setView] = useState<View>({ step: "idle" });
  const [notice, setNotice] = useState<string | null>(null);

  const refreshSession = async () => {
    const next = await getApiClient().auth.session();
    qc.setQueryData(queryKeys.session, { kind: "authenticated", session: next });
  };

  return (
    <div className="flex flex-col gap-3" data-testid="mfa-enrollment">
      <div>
        {enabled ? (
          <Badge tone="success"><Icon name="shield" className="h-3.5 w-3.5" />Authenticator app is on</Badge>
        ) : (
          <Badge tone="warning"><Icon name="warning" className="h-3.5 w-3.5" />Authenticator app is not set up</Badge>
        )}
      </div>
      {notice ? <p role="status" className="text-sm text-tone-success-fg">{notice}</p> : null}

      {view.step === "idle" ? (
        <div className="flex flex-wrap gap-2">
          {enabled ? (
            <>
              <Button icon="view" size="sm" variant="secondary" onClick={() => { setNotice(null); setView({ step: "password", action: "show" }); }}>Show QR code</Button>
              <Button icon="shield" size="sm" variant="secondary" onClick={() => { setNotice(null); setView({ step: "password", action: "disable" }); }}>Turn off</Button>
            </>
          ) : (
            <Button icon="shield" size="sm" onClick={() => { setNotice(null); setView({ step: "password", action: "enable" }); }}>Set up authenticator app</Button>
          )}
        </div>
      ) : null}

      {view.step === "password" ? (
        <PasswordStep
          action={view.action}
          onCancel={() => setView({ step: "idle" })}
          onDone={async (result) => {
            if (result.kind === "disabled") {
              await refreshSession();
              setNotice("Authenticator app turned off.");
              setView({ step: "idle" });
            } else {
              setView({ step: "scan", uri: result.uri, backupCodes: result.backupCodes });
            }
          }}
        />
      ) : null}

      {view.step === "scan" ? (
        <ScanStep
          uri={view.uri}
          backupCodes={view.backupCodes}
          onCancel={() => setView({ step: "idle" })}
          onVerified={async () => {
            await refreshSession();
            setNotice("Authenticator app is on. Keep your backup codes somewhere safe.");
            setView({ step: "idle" });
            onEnrolled?.();
          }}
        />
      ) : null}
    </div>
  );
}

type PasswordResult = { kind: "scan"; uri: string; backupCodes: string[] } | { kind: "disabled" };

function PasswordStep({ action, onCancel, onDone }: { action: "enable" | "show" | "disable"; onCancel: () => void; onDone: (r: PasswordResult) => Promise<void> }) {
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<PasswordValues>({ resolver: zodResolver(passwordSchema), defaultValues: { password: "" } });
  const label = { enable: "Continue", show: "Show QR code", disable: "Turn off" }[action];
  const onSubmit = form.handleSubmit(async ({ password }) => {
    setFormError(null);
    const auth = getApiClient().auth;
    try {
      if (action === "enable") {
        const r = await auth.enableMfa({ password });
        await onDone({ kind: "scan", uri: r.totpURI, backupCodes: r.backupCodes });
      } else if (action === "show") {
        await onDone({ kind: "scan", uri: await auth.getTotpUri({ password }), backupCodes: [] });
      } else {
        await auth.disableMfa({ password });
        await onDone({ kind: "disabled" });
      }
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors?.password) form.setError("password", { message: e.fieldErrors.password[0] });
      else setFormError(describeError(e).message);
    }
  });
  return (
    <form onSubmit={onSubmit} noValidate aria-label="Confirm your password" className="flex flex-col gap-3">
      {formError ? <p role="alert" className="text-sm text-tone-danger-fg">{formError}</p> : null}
      <FormField label="Current password" error={form.formState.errors.password?.message} required help="Needed to confirm it is you.">
        <Input type="password" autoComplete="current-password" {...form.register("password")} />
      </FormField>
      <div className="flex gap-2">
        <Button icon={action === "disable" ? "shield" : "check"} type="submit" size="sm" variant={action === "disable" ? "destructive" : "primary"} loading={form.formState.isSubmitting}>{label}</Button>
        <Button icon="close" type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function ScanStep({ uri, backupCodes, onCancel, onVerified }: { uri: string; backupCodes: string[]; onCancel: () => void; onVerified: () => Promise<void> }) {
  const [qr, setQr] = useState<string | null>(null);
  const [qrError, setQrError] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<CodeValues>({ resolver: zodResolver(codeSchema), defaultValues: { code: "" } });

  useEffect(() => {
    let live = true;
    QRCode.toDataURL(uri, { margin: 1, width: 192, errorCorrectionLevel: "M" }).then(
      (url) => live && setQr(url),
      () => live && setQrError(true),
    );
    return () => {
      live = false;
    };
  }, [uri]);

  const onSubmit = form.handleSubmit(async ({ code }) => {
    setFormError(null);
    try {
      await getApiClient().auth.verifyMfa({ code });
      await onVerified();
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors?.code) form.setError("code", { message: e.fieldErrors.code[0] });
      else setFormError(describeError(e).message);
    }
  });

  const secret = secretOf(uri);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">Scan this QR code with an authenticator app, then enter the 6 digit code it shows.</p>
      {qr ? (
        // eslint-disable-next-line @next/next/no-img-element -- local data URL, nothing to optimize
        <img src={qr} alt="QR code for your authenticator app" width={192} height={192} className="rounded-md border bg-white" />
      ) : qrError ? (
        <p role="alert" className="text-sm text-tone-danger-fg">Could not draw the QR code. Enter the setup key by hand instead.</p>
      ) : (
        <Skeleton className="h-48 w-48" />
      )}
      {secret ? (
        <p className="text-xs text-foreground-muted">Cannot scan? Enter this setup key: <code data-testid="mfa-secret" className="break-all font-mono text-foreground">{secret}</code></p>
      ) : null}

      {backupCodes.length > 0 ? (
        <section aria-label="Backup codes" className="flex flex-col gap-2 rounded-md border p-3">
          <p className="text-sm font-medium">Backup codes</p>
          <p className="text-xs text-foreground-muted">Each code works once if you lose your device. They are shown only now. Store them somewhere safe.</p>
          <ul className="grid grid-cols-2 gap-1 font-mono text-sm">
            {backupCodes.map((c) => <li key={c}>{c}</li>)}
          </ul>
        </section>
      ) : null}

      <form onSubmit={onSubmit} noValidate aria-label="Verify authenticator code" className="flex flex-col gap-3">
        {formError ? <p role="alert" className="text-sm text-tone-danger-fg">{formError}</p> : null}
        <FormField label="Authentication code" error={form.formState.errors.code?.message} required>
          <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} {...form.register("code")} />
        </FormField>
        <div className="flex gap-2">
          <Button icon="shield" type="submit" size="sm" loading={form.formState.isSubmitting}>Verify and turn on</Button>
          <Button icon="close" type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </div>
  );
}
