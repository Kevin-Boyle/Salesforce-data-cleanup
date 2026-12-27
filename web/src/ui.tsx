import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ObjectName, PairSide } from '../../src/app/types.ts';
import type { Letter } from '../../src/rules/grades.ts';
import { call } from './api.ts';
import { useLoad, useSettled, useSummary } from './hooks.ts';

export const LETTERS: Letter[] = ['A', 'B', 'C', 'D', 'F'];

export function GradeMark({ letter }: { letter: Letter }) {
    return <span className={`grade grade-${letter}`} aria-label={`Grade ${letter}`}>{letter}</span>;
}

/** Opens the record in Salesforce. The sample records are not in a real org, so they have no link. */
export function RecordLink({ id, name }: { id: string; name: string }) {
    const { org } = useSummary().summary;
    return org.isDemo ? <span className="record-name">{name}</span> : <a className="record-name" href={`${org.url}/${id}`} target="_blank" rel="noreferrer">{name}</a>;
}

export function Message({ kind = 'bad', children }: { kind?: 'bad' | 'good' | 'warn' | 'info'; children: ReactNode }) {
    return <div className={`message message-${kind}`} role={kind === 'bad' ? 'alert' : 'status'}>{children}</div>;
}

export function Notes({ notes }: { notes: string[] }) {
    return notes.length === 0 ? null : <ul className="notes">{notes.map((note) => <li key={note}>{note}</li>)}</ul>;
}

export function Loading({ text = 'Loading' }: { text?: string }) {
    return <p className="loading" role="status">{text}…</p>;
}

export function Pager({ page, size, total, onChange }: { page: number; size: number; total: number; onChange: (page: number) => void }) {
    if (total <= size) {
        return null;
    }
    const last = Math.ceil(total / size) - 1;
    return (
        <nav className="pager" aria-label="Pages">
            <button type="button" disabled={page === 0} onClick={() => onChange(page - 1)}>Previous</button>
            <span>{(page * size + 1).toLocaleString()} to {Math.min(total, (page + 1) * size).toLocaleString()} of {total.toLocaleString()}</span>
            <button type="button" disabled={page >= last} onClick={() => onChange(page + 1)}>Next</button>
        </nav>
    );
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
    const element = useRef<HTMLDialogElement>(null);
    useEffect(() => { element.current?.showModal(); }, []);
    return (
        <dialog ref={element} aria-label={title} onCancel={(event) => { event.preventDefault(); onClose(); }}>
            <h2>{title}</h2>
            {children}
        </dialog>
    );
}

export function Tabs<T extends string>({ items, value, onChange, label }: { items: { value: T; label: string }[]; value: T; onChange: (value: T) => void; label: string }) {
    return (
        <div className="tabs" role="group" aria-label={label}>
            {items.map((item) => (
                <button key={item.value} type="button" aria-pressed={item.value === value} onClick={() => onChange(item.value)}>{item.label}</button>
            ))}
        </div>
    );
}

export function SearchBox({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
    const [text, setText] = useState(value);
    const settled = useSettled(text);
    const sent = useRef(value);
    useEffect(() => {
        if (settled !== sent.current) {
            sent.current = settled;
            onChange(settled);
        }
    }, [settled, onChange]);
    useEffect(() => {
        // The Back button can change the value.
        if (value !== sent.current) {
            sent.current = value;
            setText(value);
        }
    }, [value]);
    return <input type="search" aria-label={label} placeholder={label} value={text} onChange={(event) => setText(event.target.value)} />;
}

/** Finds one account or contact by name. It looks in the results of the last scan. */
export function RecordPicker({ objectName, exclude = [], label, onPick }: {
    objectName: ObjectName; exclude?: string[]; label: string; onPick: (record: PairSide) => void;
}) {
    const [text, setText] = useState('');
    const settled = useSettled(text);
    const { data, error } = useLoad(() => call('findRecords', objectName, settled), [objectName, settled]);
    const found = (data ?? []).filter((record) => !exclude.includes(record.id));
    return (
        <div className="picker">
            <input type="search" aria-label={label} placeholder={label} value={text} onChange={(event) => setText(event.target.value)} />
            {error && <Message>{error}</Message>}
            {settled.trim().length > 1 && (
                <ul>
                    {found.map((record) => (
                        <li key={record.id}>
                            <button type="button" onClick={() => { onPick(record); setText(''); }}>
                                <strong>{record.name}</strong> <span className="quiet">{record.detail}</span>
                            </button>
                        </li>
                    ))}
                    {data && found.length === 0 && <li className="quiet">No record has this text. A record that is newer than the last scan is not in this list.</li>}
                </ul>
            )}
        </div>
    );
}
