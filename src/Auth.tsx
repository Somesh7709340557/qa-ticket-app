import { useState, type FormEvent } from 'react'
import { supabase } from './supabaseClient'

export default function Auth() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [statusMessage, setStatusMessage] = useState('')
  const [isLoading, setIsLoading] = useState(false)

  async function handleSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setIsLoading(true)
    setErrorMessage('')
    setStatusMessage('')

    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    })

    if (error) {
      setErrorMessage(error.message)
    }

    setIsLoading(false)
  }

  async function handlePasswordResetRequest() {
    const normalizedEmail = email.trim()
    setErrorMessage('')
    setStatusMessage('')

    if (!normalizedEmail) {
      setErrorMessage('Enter your email address first, then choose Forgot password.')
      return
    }

    setIsLoading(true)
    const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
      redirectTo: window.location.origin,
    })

    if (error) {
      setErrorMessage(error.message)
    } else {
      setStatusMessage('If this email has an account, a password reset link has been sent.')
    }

    setIsLoading(false)
  }

  return (
    <main className="auth-page">
      <header className="auth-header">
        <div className="auth-brand">
          <img src="/infoneo-logo.svg" alt="Infoneo Technologies" />
          <span className="auth-brand-divider" aria-hidden="true" />
          <span className="auth-product-name">
            <span>TEAM QUALITY OPERATIONS</span>
            <strong>Ticket Management</strong>
          </span>
        </div>
        <span className="auth-workspace-label"><i aria-hidden="true" /> Team workspace</span>
      </header>

      <div className="auth-layout">
        <section className="auth-intro" aria-labelledby="auth-intro-title">
          <p className="auth-eyebrow">INFONEO · QUALITY OPERATIONS</p>
          <h1 id="auth-intro-title">
            Great service starts with
            <span> clear ownership.</span>
          </h1>
          <p className="auth-intro-copy">
            Keep tickets, service levels, and team work in view from one shared workspace.
          </p>
          <div className="auth-feature-list" aria-label="Workspace capabilities">
            <span><b aria-hidden="true">✓</b> Ticket visibility</span>
            <span><b aria-hidden="true">✓</b> SLA tracking</span>
            <span><b aria-hidden="true">✓</b> Team coordination</span>
          </div>
          <div className="auth-contribution">
            <span className="auth-contribution-mark" aria-hidden="true">✦</span>
            <div className="auth-contribution-copy">
              <p>
                Designed &amp; built by <strong>Somesh Landge</strong>{' '}
                <span className="auth-contribution-role">(Quality Analyst)</span>
              </p>
            </div>
          </div>
        </section>

        <section className="auth-card-wrap" aria-label="Sign in to Ticket Management">
          <form onSubmit={handleSignIn} className="auth-card">
            <div className="auth-card-heading">
              <span className="auth-card-kicker">YOUR WORKSPACE</span>
              <h2>Welcome back</h2>
              <p>Sign in with your work account to continue.</p>
            </div>

            <label className="auth-field">
              <span>Email address</span>
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="name@company.com"
              />
            </label>

            <label className="auth-field">
              <span>Password</span>
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Enter your password"
              />
            </label>

            {errorMessage && <p className="auth-message auth-error" role="alert">{errorMessage}</p>}
            {statusMessage && <p className="auth-message auth-success" role="status">{statusMessage}</p>}

            <button className="auth-submit" type="submit" disabled={isLoading}>
              <span>{isLoading ? 'Signing in…' : 'Sign in'}</span>
              {!isLoading && <span className="auth-submit-arrow" aria-hidden="true">→</span>}
            </button>
            <button
              type="button"
              className="auth-forgot"
              disabled={isLoading}
              onClick={() => void handlePasswordResetRequest()}
            >
              Forgot password?
            </button>
            <div className="auth-card-footer">
              <span className="auth-lock" aria-hidden="true">✓</span>
              For authorized team members
            </div>
          </form>
        </section>
      </div>
    </main>
  )
}

export function PasswordRecovery({ onComplete }: { onComplete: () => void }) {
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [passwordSaved, setPasswordSaved] = useState(false)

  async function handlePasswordUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setErrorMessage('')

    if (password !== confirmPassword) {
      setErrorMessage('The passwords do not match.')
      return
    }

    setIsLoading(true)
    const { error } = await supabase.auth.updateUser({ password })
    setIsLoading(false)

    if (error) {
      setErrorMessage(error.message)
      return
    }

    setPasswordSaved(true)
  }

  const cardStyle = {
    display: 'grid',
    gap: '16px',
    width: '100%',
    maxWidth: '400px',
    padding: '28px',
    border: '1px solid #e2e8f0',
    borderRadius: '12px',
    background: 'white',
    color: '#172033',
  } as const

  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        padding: '24px',
      }}
    >
      {passwordSaved ? (
        <section style={cardStyle}>
          <div>
            <h1 style={{ margin: '0 0 8px' }}>Password updated</h1>
            <p style={{ margin: 0, color: '#64748b' }}>
              Your admin password is ready. Continue to the ticket dashboard.
            </p>
          </div>
          <button className="primary-button" type="button" onClick={onComplete}>
            Continue to dashboard
          </button>
        </section>
      ) : (
        <form onSubmit={handlePasswordUpdate} style={cardStyle}>
          <div>
            <h1 style={{ margin: '0 0 8px' }}>Set a new password</h1>
            <p style={{ margin: 0, color: '#64748b' }}>
              Choose a password for your QA Ticket Management account.
            </p>
          </div>

          <label style={{ display: 'grid', gap: '6px' }}>
            New password
            <input
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>

          <label style={{ display: 'grid', gap: '6px' }}>
            Confirm new password
            <input
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
            />
          </label>

          {errorMessage && (
            <p role="alert" style={{ margin: 0, color: '#b91c1c' }}>
              {errorMessage}
            </p>
          )}

          <button className="primary-button" type="submit" disabled={isLoading}>
            {isLoading ? 'Saving password…' : 'Save new password'}
          </button>
        </form>
      )}
    </main>
  )
}
