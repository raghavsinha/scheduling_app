/** The app's small component kit. Screens use these instead of raw markup, so the look lives in one place. */
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { errorMessage } from '@/lib/api';

type Variant = 'default' | 'primary' | 'danger' | 'link';
export function Button({ variant = 'default', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button type="button" className={`btn ${variant === 'default' ? '' : variant} ${className}`} {...props} />;
}

export function Card({ title, actions, children }: { title?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      {(title || actions) && <div className="spread" style={{ marginBottom: 12 }}>{title && <h2>{title}</h2>}{actions}</div>}
      {children}
    </section>
  );
}

export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return <label className="field">{label}{children}{hint && <span className="muted small">{hint}</span>}</label>;
}

export const TextInput = (props: InputHTMLAttributes<HTMLInputElement>) => <input className="input" {...props} />;
export const Select = (props: SelectHTMLAttributes<HTMLSelectElement>) => <select className="input" {...props} />;
export const TextArea = (props: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea className="input" rows={4} {...props} />;

export function Badge({ tone, children }: { tone?: 'accent' | 'warn' | 'ok'; children: ReactNode }) {
  return <span className={`badge ${tone ?? ''}`}>{children}</span>;
}

export function Banner({ tone, children }: { tone?: 'warn' | 'error'; children: ReactNode }) {
  return <div className={`banner ${tone ?? ''}`} role={tone === 'error' ? 'alert' : 'status'}>{children}</div>;
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>;

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    // A div, not <header>: the app's top bar is the page's only banner landmark.
    <div className="spread">
      <div><h1>{title}</h1>{subtitle && <p className="muted">{subtitle}</p>}</div>
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}

/** Shows a query's loading and error states, and the children once data is there. */
export function Loader<T>({ query, children }: { query: { data?: T; error: unknown; isPending: boolean }; children: (data: T) => ReactNode }) {
  if (query.isPending) return <p className="muted" aria-busy="true">Loading…</p>;
  if (query.error) return <Banner tone="error">{errorMessage(query.error)}</Banner>;
  return <>{children(query.data as T)}</>;
}
