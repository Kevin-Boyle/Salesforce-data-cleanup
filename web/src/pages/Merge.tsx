import { useMemo, useState } from 'react';
import type { FieldInfo, MergeOutcome, ObjectName, RecordData, Redirect } from '../../../src/app/types.ts';
import {
    changesFor, chooseRecord, clearChoice, createModel, groupOf, masterOf, problemsIn, removedFrom, requestFor, resultFor, setMaster, TYPED, typeValue,
    type FieldGroup, type MergeModel
} from '../../../src/rules/merge.ts';
import { call } from '../api.ts';
import { goTo, linkTo, plural, useAction, useLoad, useSummary, type Route } from '../hooks.ts';
import { Dialog, Loading, Message, Notes, RecordLink, RecordPicker } from '../ui.tsx';
import { FieldEditor } from './FieldEditor.tsx';
import { LinkedRecords } from './LinkedRecords.tsx';

const GROUPS: { name: FieldGroup; label: string }[] = [
    { name: 'different', label: 'Different values' }, { name: 'same', label: 'Same values' }, { name: 'locked', label: 'Locked by Salesforce' }
];

export function Merge({ route }: { route: Route }) {
    const objectName: ObjectName = route.path[1] === 'Contact' ? 'Contact' : 'Account';
    const ids = (route.path[2] ?? '').split(',').filter(Boolean);
    const { data, error, isLoading, reload } = useLoad(() => call('openRecords', objectName, ids), []);
    return (
        <>
            <div className="heading">
                <h1>Merge {objectName === 'Account' ? 'accounts' : 'contacts'}</h1>
                <a href={linkTo(`duplicates/${objectName}`)}>Back to duplicates</a>
            </div>
            {error && <Message>{error} <button type="button" onClick={() => void reload()}>Load the records again</button></Message>}
            {isLoading && !data && <Loading text="Reading all fields" />}
            {data && <Compare key={data.records.map((record) => record.version).join()} objectName={objectName} ids={ids} fields={data.fields} records={data.records} reload={reload} />}
        </>
    );
}

function Compare({ objectName, ids, fields, records, reload }: { objectName: ObjectName; ids: string[]; fields: FieldInfo[]; records: RecordData[]; reload: () => Promise<void> }) {
    const { summary, reload: reloadSummary } = useSummary();
    const [model, setModel] = useState(() => createModel(fields, records, ids[0]!));
    const [redirects, setRedirects] = useState<Redirect[]>([]);
    const [shown, setShown] = useState<Record<FieldGroup, boolean>>({ different: true, same: false, locked: false });
    const [isConfirming, setConfirming] = useState(false);
    const [outcome, setOutcome] = useState<MergeOutcome | null>(null);
    const links = useLoad(() => call('countLinks', objectName, ids), []);
    const action = useAction();

    const rows = useMemo(() => fields
        .map((field) => ({ field, group: groupOf(model, field) }))
        .sort((a, b) => a.field.label.localeCompare(b.field.label)), [fields, model]);
    const changes = changesFor(model);
    const problems = problemsIn(model);
    const master = masterOf(model);
    const removed = removedFrom(model);
    const removedNames = removed.map((record) => record.name).join(' and ');

    // A redirect to a record that is not there after the merge has no use.
    const changeMaster = (id: string) => {
        setModel(setMaster(model, id));
        setRedirects([]);
    };
    const merge = () => action.run(async () => {
        const result = await call('merge', requestFor(model, objectName, links.data ?? [], redirects));
        setConfirming(false);
        setOutcome(result);
        window.scrollTo(0, 0);
        await reloadSummary();
    });

    if (outcome) {
        const { isMerged } = outcome;
        return (
            <section className="outcome">
                <Message kind={outcome.status === 'Completed' ? 'good' : outcome.status === 'Check' ? 'warn' : 'bad'}>
                    {isMerged ? <>{removedNames} is merged into <RecordLink id={master.id} name={master.name} />{master.name.endsWith('.') ? '' : '.'}</> : 'The records are not merged.'}
                    <Notes notes={outcome.notes} />
                </Message>
                {isMerged && <p>You can restore the removed records from the <a href="#/log">change log</a> while they are in the Salesforce Recycle Bin. The usual time is 15 days.</p>}
                <div className="buttons">
                    {isMerged
                        ? <a className="button primary" href={linkTo(`duplicates/${objectName}`)}>Next pair</a>
                        : <button type="button" onClick={() => void reload().then(() => setOutcome(null))}>Load the records again</button>}
                </div>
            </section>
        );
    }
    const counts = Object.fromEntries(GROUPS.map(({ name }) => [name, rows.filter((row) => row.group === name).length]));
    return (
        <>
            <div className="filters">
                {GROUPS.slice(1).map(({ name, label }) => (
                    <label key={name}>
                        <input type="checkbox" checked={shown[name]} onChange={(event) => setShown({ ...shown, [name]: event.target.checked })} /> {label} ({counts[name]})
                    </label>
                ))}
                {ids.length < 3 && (
                    <RecordPicker objectName={objectName} exclude={ids} label="Add a third record" onPick={(record) => goTo(`merge/${objectName}/${[...ids, record.id].join(',')}`)} />
                )}
            </div>
            <div className="wide">
                <table className="compare">
                    <thead>
                        <tr>
                            <th scope="col">Field</th>
                            {records.map((record) => (
                                <th key={record.id} scope="col" className={record.id === master.id ? 'is-master' : undefined}>
                                    <RecordLink id={record.id} name={record.name} />
                                    <label><input type="radio" name="master" checked={record.id === master.id} onChange={() => changeMaster(record.id)} /> Keep this record</label>
                                </th>
                            ))}
                            <th scope="col" className="final">After the merge</th>
                        </tr>
                    </thead>
                    {GROUPS.filter(({ name }) => shown[name]).map(({ name, label }) => (
                        <tbody key={name}>
                            <tr><th colSpan={records.length + 2} scope="colgroup" className="group">{label} ({counts[name]})</th></tr>
                            {rows.filter((row) => row.group === name).map(({ field }) => <FieldRow key={field.name} field={field} model={model} setModel={setModel} />)}
                        </tbody>
                    ))}
                </table>
            </div>
            <LinkedRecords objectName={objectName} model={model} relations={links.data} error={links.error} redirects={redirects} setRedirects={setRedirects} />
            {problems.length > 0 && <Message>Correct these before you merge:<Notes notes={problems} /></Message>}
            <div className="merge-bar">
                <p>
                    <strong>{master.name}</strong> stays. <strong>{removedNames}</strong> goes to the Recycle Bin.
                    {' '}{plural(Object.keys(changes).length, 'field')} on {master.name} will change.
                </p>
                {!summary.changesEnabled && <a href="#/setup">Turn on changes in Setup to merge</a>}
                <button type="button" className="primary" disabled={problems.length > 0 || !links.data || !summary.changesEnabled} onClick={() => setConfirming(true)}>
                    {links.data ? 'Merge' : 'Counting linked records…'}
                </button>
            </div>
            {isConfirming && (
                <Dialog title={`Merge ${removedNames} into ${master.name}?`} onClose={() => { if (!action.isBusy) { setConfirming(false); } }}>
                    <Confirmation model={model} changes={changes} moved={movedText(model, links.data ?? [], redirects)} />
                    {!summary.org.isDemo && !summary.org.isSandbox && <Message kind="warn">This is the production org {summary.org.name}.</Message>}
                    {action.error && <Message>{action.error} <button type="button" onClick={() => void reload()}>Load the records again</button></Message>}
                    <div className="buttons">
                        <button type="button" disabled={action.isBusy} onClick={() => setConfirming(false)}>Cancel</button>
                        <button type="button" className="primary" disabled={action.isBusy} onClick={merge}>{action.isBusy ? 'Merging…' : 'Merge'}</button>
                    </div>
                </Dialog>
            )}
        </>
    );
}

function movedText(model: MergeModel, relations: { counts: number[] }[], redirects: Redirect[]): string {
    const total = relations.reduce((sum, relation) => sum + relation.counts.reduce((part, count, i) => part + (model.records[i]?.id === model.masterId ? 0 : count), 0), 0);
    return redirects.length === 0
        ? `${plural(total, 'linked record')} will move to ${masterOf(model).name}`.replace(/\.?$/, ".")
        : `${plural(total - redirects.length, 'linked record')} will move to ${masterOf(model).name}, and ${redirects.length} to the records that you chose.`;
}

function Confirmation({ model, changes, moved }: { model: MergeModel; changes: Record<string, string | null>; moved: string }) {
    const before = masterOf(model);
    const changed = model.fields.filter((field) => field.name in changes);
    return (
        <>
            <p>{moved}</p>
            {changed.length === 0 ? <p>No field changes.</p> : (
                <table className="changes">
                    <thead><tr><th scope="col">Field</th><th scope="col">Now</th><th scope="col">After</th></tr></thead>
                    <tbody>
                        {changed.map((field) => (
                            <tr key={field.name}>
                                <th scope="row">{field.label}</th>
                                <td><Value field={field} value={before.values[field.name] ?? null} names={namesOf(model)} /></td>
                                <td><Value field={field} value={changes[field.name] ?? null} names={namesOf(model)} /></td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </>
    );
}

/** Returns the names of all records that the lookup fields point to. The key is the record ID. */
function namesOf(model: MergeModel): Record<string, string> {
    return Object.fromEntries(model.records.flatMap((record) => Object.entries(record.names).map(([field, name]) => [record.values[field], name])));
}

function Value({ field, value, names }: { field: FieldInfo; value: string | null; names: Record<string, string> }) {
    if (value === null) {
        return <span className="blank">Empty</span>;
    }
    if (field.type === 'boolean') {
        return value === 'true' ? 'Yes' : 'No';
    }
    if (field.type === 'datetime') {
        return new Date(value).toLocaleString();
    }
    if (field.type === 'currency' || field.type === 'int') {
        return Number(value).toLocaleString();
    }
    return names[value] ?? field.choices?.find((choice) => choice.value === value)?.label ?? value;
}

function FieldRow({ field, model, setModel }: { field: FieldInfo; model: MergeModel; setModel: (model: MergeModel) => void }) {
    const [isEditing, setEditing] = useState(false);
    const [typedNames, setTypedNames] = useState<Record<string, string>>({});
    const result = resultFor(model, field);
    const names = { ...namesOf(model), ...typedNames };
    return (
        <tr>
            <th scope="row">{field.label}</th>
            {model.records.map((record) => {
                const value = <Value field={field} value={record.values[field.name] ?? null} names={names} />;
                const isUsed = result.source === record.id;
                return (
                    <td key={record.id} className={field.canEdit && isUsed ? 'is-used' : undefined}>
                        {field.canEdit
                            ? <label><input type="radio" name={`field-${field.name}`} checked={isUsed} aria-label={`Use ${field.label} of ${record.name}`} onChange={() => { setEditing(false); setModel(chooseRecord(model, field.name, record.id)); }} /><span>{value}</span></label>
                            : value}
                    </td>
                );
            })}
            <td className="final">
                {isEditing
                    ? (
                        <div className="editor">
                            <FieldEditor field={field} value={result.value} onChange={(value, name) => {
                                if (value && name) {
                                    setTypedNames({ ...typedNames, [value]: name });
                                }
                                setModel(typeValue(model, field.name, value));
                            }} />
                            <button type="button" className="link" onClick={() => setEditing(false)}>Done</button>
                            <button type="button" className="link" onClick={() => { setEditing(false); setModel(clearChoice(model, field.name)); }}>Undo</button>
                        </div>
                    )
                    : (
                        <>
                            <span><Value field={field} value={result.value} names={names} />{result.source === TYPED && <span className="typed"> Typed</span>}</span>
                            {field.canEdit && <button type="button" className="link" aria-label={`Type a value for ${field.label}`} onClick={() => setEditing(true)}>Edit</button>}
                        </>
                    )}
            </td>
        </tr>
    );
}
