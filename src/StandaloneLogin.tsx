import AccountEntry from "./standalone/AccountEntry";
import LoginParticleCloud from "./standalone/LoginParticleCloud";
import { FormEvent, useId, useMemo, useState } from "react";
import "./StandaloneLogin.css";
import FontAwesomeIcon from "./FontAwesomeIcon";
import LanguageToggle from "./LanguageToggle";
import {
  DEFAULT_TOURS_LANGUAGE,
  localizeUserFacingMessage,
  translate,
  type ToursLanguage,
} from "./i18n";

export interface CityToursLoginProps {
  onLogin: (issuer: string) => void | Promise<void>;
  defaultIssuer?: string;
  busy?: boolean;
  error?: string | null;
  language?: ToursLanguage;
  onLanguageChange?: (language: ToursLanguage) => void;
}

interface Provider {
  label: string;
  url: string;
}

export const CITY_TOURS_PROVIDERS: readonly Provider[] = [
  {
    label: "TMDT Solid",
    url: "https://solid-community-server.tmdt.info",
  },
  {
    label: "Solid Community",
    url: "https://solidcommunity.net",
  },
] as const;

/**
 * Accept an HTTP(S) Solid issuer while rejecting credentials, fragments and
 * query strings. HTTP remains available for local development providers.
 */
export function normalizeSolidIssuer(value: string): string | null {
  const candidate = value.trim();
  if (!candidate) return null;

  try {
    const url = new URL(candidate);
    const localHttp =
      url.protocol === "http:" &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]");
    if (
      (url.protocol !== "https:" && !localHttp) ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      return null;
    }

    return url.href.replace(/\/$/, "");
  } catch {
    return null;
  }
}

export default function StandaloneLogin({
  onLogin,
  defaultIssuer = CITY_TOURS_PROVIDERS[0].url,
  busy = false,
  error = null,
  language = DEFAULT_TOURS_LANGUAGE,
  onLanguageChange,
}: CityToursLoginProps) {
  const defaultProvider = CITY_TOURS_PROVIDERS.some((provider) => provider.url === defaultIssuer)
    ? defaultIssuer
    : CITY_TOURS_PROVIDERS[0].url;
  const [selectedIssuer, setSelectedIssuer] = useState(defaultProvider);
  const [customIssuer, setCustomIssuer] = useState(
    defaultIssuer !== defaultProvider ? defaultIssuer : ""
  );
  const customInputId = useId();
  const customValue = customIssuer.trim();
  const normalizedCustomIssuer = useMemo(
    () => (customValue ? normalizeSolidIssuer(customValue) : null),
    [customValue]
  );
  const customIsInvalid = customValue.length > 0 && !normalizedCustomIssuer;
  const issuerToLogin = customValue ? normalizedCustomIssuer : selectedIssuer;
  const visibleError = localizeUserFacingMessage(error, language);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!issuerToLogin || busy) return;
    void onLogin(issuerToLogin);
  };

  return (
    <main className="city-tours-login" data-standalone-login>
      <div className="city-tours-login__stage" data-standalone-login-stage>
        <section className="city-tours-login__shell" data-standalone-login-card aria-labelledby="city-tours-login-title">
          <header className="city-tours-login__hero" data-standalone-login-heading>
            <div className="city-tours-login__hero-left">
              <span className="city-tours-login__brand-icon" aria-hidden="true">
                <FontAwesomeIcon icon="route" />
              </span>
              <h1 id="city-tours-login-title" className="city-tours-login__title">City Tours</h1>
            </div>
          </header>

          <LoginParticleCloud label="City Tours" />

          <p className="city-tours-login__intro">{language === "de" ? "Plane Touren in Wuppertal. Speichere sie privat und entscheide selbst, was du teilst." : "Plan tours in Wuppertal. Save them privately and choose what you share."}</p>


          <form className="city-tours-login__card" data-standalone-login-form onSubmit={submit} noValidate>
          <p>{language === "de" ? "Melde dich mit deinem Solid-Konto an. Dein Pod ist dein persönlicher Datenspeicher; du bestimmst, wer Zugriff erhält." : "Sign in with your Solid account. Your Pod is your personal data store; you choose who has access."}</p>
          <fieldset className="city-tours-login__fieldset" disabled={busy}>
            <legend className="city-tours-login__legend">{translate(language, "suggestedProviders")}</legend>
            <div className="city-tours-login__providers">
              {CITY_TOURS_PROVIDERS.map((provider) => {
                const active = !customValue && selectedIssuer === provider.url;
                return (
                  <button
                    key={provider.url}
                    className={`city-tours-login__provider${active ? " city-tours-login__provider--active" : ""}`}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setSelectedIssuer(provider.url);
                      setCustomIssuer("");
                    }}
                  >
                    <span className="city-tours-login__radio" aria-hidden="true" />
                    <span className="city-tours-login__provider-copy">
                      <strong>{provider.label}</strong>
                      <span>{provider.url}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <details className="city-tours-login__custom" open={customValue ? true : undefined}>
            <summary>{language === "de" ? "Anderer Pod-Anbieter" : "Another Pod provider"}</summary>
            <label className="city-tours-login__label" htmlFor={customInputId}>
              {translate(language, "customIssuer")}
            </label>
            <div className="city-tours-login__input-wrap">
              <input
                id={customInputId}
                className={`city-tours-login__input${customIsInvalid ? " city-tours-login__input--invalid" : ""}`}
                type="url"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder={translate(language, "customIssuerPlaceholder")}
                value={customIssuer}
                disabled={busy}
                aria-invalid={customIsInvalid}
                aria-describedby={customIsInvalid ? `${customInputId}-error` : undefined}
                onChange={(event) => setCustomIssuer(event.target.value)}
              />
              {customValue && (
                <button
                  className="city-tours-login__clear"
                  type="button"
                  aria-label={translate(language, "clearCustomIssuer")}
                  title={translate(language, "returnToProviders")}
                  disabled={busy}
                  onClick={() => setCustomIssuer("")}
                >
                  ×
                </button>
              )}
            </div>
            {customIsInvalid && (
              <p id={`${customInputId}-error`} className="city-tours-login__validation" role="alert">
                {translate(language, "invalidIssuer")}
              </p>
            )}
          </details>

          {visibleError && (
            <div className="city-tours-login__error" role="alert">
              <span aria-hidden="true">!</span>
              <p>{visibleError}</p>
            </div>
          )}

          <footer className="city-tours-login__actions" data-standalone-login-actions>
            {onLanguageChange && (
              <div className="city-tours-login__language">
                <LanguageToggle language={language} onChange={onLanguageChange} />
              </div>
            )}
            <AccountEntry language={language} onLogin={onLogin} disabled={busy} />
            <button
              className="city-tours-login__submit"
              type="submit"
              disabled={!issuerToLogin || busy}
            >
              <FontAwesomeIcon icon="right-from-bracket" />
              {busy ? translate(language, "redirecting") : translate(language, "login")}
            </button>
          </footer>
          </form>
        </section>
      </div>
    </main>
  );
}
