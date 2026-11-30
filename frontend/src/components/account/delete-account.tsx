"use client";

import { useRef, useState } from "react";

import { useAccount } from "@/components/auth/auth-gate";
import {
  buttonDanger,
  buttonSecondary,
  errorText,
  fieldLabel,
  input,
  sectionTitle,
} from "@/components/ui";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { ApiError } from "@/lib/api/client";

/** The last section of the account page: deletes the account after a confirmation. */
export function DeleteAccountSection() {
  const [confirming, setConfirming] = useState(false);

  return (
    <section className="flex flex-col items-start gap-3 border-t border-line pt-8">
      <h2 className={sectionTitle}>Delete account</h2>
      <p className="text-muted">
        Permanently deletes your account with your learning profile, lessons and progress.
      </p>
      <button type="button" className={buttonDanger} onClick={() => setConfirming(true)}>
        Delete account
      </button>
      <DeleteAccountDialog open={confirming} onClose={() => setConfirming(false)} />
    </section>
  );
}

function DeleteAccountDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dialog = useModalDialog(open, onClose);
  const [deleting, setDeleting] = useState(false);

  return (
    <dialog
      {...dialog}
      // Escape cancels, except while the account is being deleted.
      onCancel={(event) => {
        if (deleting) event.preventDefault();
      }}
      aria-labelledby="delete-account-title"
      aria-describedby="delete-account-text"
      // At the top on phones, where the keyboard would cover a bottom sheet's buttons.
      className="mx-auto mb-auto mt-4 w-[calc(100%-2rem)] max-w-md rounded-3xl border border-line bg-paper text-ink backdrop:bg-black/40 sm:m-auto"
    >
      {/* Mounted only while open, so every opening starts with an empty field. */}
      {open ? (
        <DeleteAccountForm deleting={deleting} onDeleting={setDeleting} onCancel={onClose} />
      ) : null}
    </dialog>
  );
}

/** Shows which account it is and asks for its password, as changing the password does. */
function DeleteAccountForm({
  deleting,
  onDeleting,
  onCancel,
}: {
  deleting: boolean;
  onDeleting: (deleting: boolean) => void;
  onCancel: () => void;
}) {
  const { account, deleteAccount } = useAccount();
  const passwordRef = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!password || deleting) return;
    onDeleting(true);
    setError(null);
    try {
      // Signs out on success, which replaces this page with the sign-in screen.
      await deleteAccount(password);
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Could not reach the server. Check your internet connection, then try again.",
      );
      onDeleting(false);
      passwordRef.current?.select();
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col p-6">
      <h2 id="delete-account-title" className={sectionTitle}>
        Delete your account?
      </h2>
      <p id="delete-account-text" className="mt-2 text-[15px] leading-relaxed text-muted">
        The account{" "}
        <span className="font-semibold text-ink wrap-anywhere">{account.email}</span> will be
        deleted with your learning profile, lessons and progress. You can&apos;t undo this.
      </p>
      {/* Tells password managers which account's password to fill in. */}
      <input type="text" autoComplete="username" value={account.email} readOnly hidden />
      <div className="mt-5 flex flex-col gap-2">
        <label htmlFor="delete-account-password" className={fieldLabel}>
          Your password
        </label>
        <input
          ref={passwordRef}
          id="delete-account-password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={128}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          // Not disabled, so the field keeps the focus for another try.
          readOnly={deleting}
          className={input}
        />
      </div>
      {error ? (
        <p className={`mt-3 ${errorText}`} role="alert">
          {error}
        </p>
      ) : null}
      <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          className={buttonSecondary}
          onClick={onCancel}
          disabled={deleting}
        >
          Keep account
        </button>
        <button type="submit" className={buttonDanger} disabled={!password || deleting}>
          {deleting ? "Deleting…" : "Delete account"}
        </button>
      </div>
    </form>
  );
}
