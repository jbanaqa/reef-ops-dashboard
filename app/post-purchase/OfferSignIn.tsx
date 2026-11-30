"use client";

import { useActionState, useId, useState } from "react";
import styles from "./offer-sign-in.module.css";

export type OfferSignInState = { error?: string };
export type OfferSignInAction = (previous: OfferSignInState, formData: FormData) => Promise<OfferSignInState>;

export default function OfferSignIn({ signIn }: { signIn: OfferSignInAction }) {
  const errorId = useId();
  const [username, setUsername] = useState("");
  const [state, submit, pending] = useActionState(signIn, {});
  const error = pending ? undefined : state.error;

  return (
    <section className={`card ${styles.panel}`} aria-labelledby="offer-sign-in">
      <h2 className="card-title" id="offer-sign-in">Sign in to manage offer controls</h2>
      <p>Use your Reef Ops username and password.</p>
      <form action={submit} aria-labelledby="offer-sign-in" aria-describedby={error ? errorId : undefined}>
        <div className={styles.fields}>
          <label className="form-label">
            Username
            <input
              className="form-input"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={username}
              onChange={event => setUsername(event.currentTarget.value)}
            />
          </label>
          <label className="form-label">
            Password
            <input className="form-input" name="password" type="password" autoComplete="current-password" required />
          </label>
          <button type="submit" className="button button-primary" disabled={pending}>
            {pending ? "Signing in…" : "Sign in"}
          </button>
        </div>
        <span className="sr-only" role="status">{pending && "Signing in"}</span>
        {error && <p className={styles.error} id={errorId} role="alert">{error}</p>}
      </form>
    </section>
  );
}
