import type {ReactNode} from 'react';

/** One inspector tool: a heading, grouped cards that scroll, and the main action pinned to the bottom. */
export function Section({title, children, hint, action}: {title: string; children: ReactNode; hint?: string; action?: ReactNode}) {
  return (
    <section className="panel">
      <div className="panel-body">
        <header className="panel-head"><h2>{title}</h2>{hint && <p className="hint">{hint}</p>}</header>
        {children}
      </div>
      {action && <div className="panel-action">{action}</div>}
    </section>
  );
}

export function Card({title, children, extra}: {title: string; children: ReactNode; extra?: ReactNode}) {
  return <div className="card" role="group" aria-label={title}><div className="card-head"><h3>{title}</h3>{extra}</div>{children}</div>;
}

