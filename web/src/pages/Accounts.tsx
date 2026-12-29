import { useState } from 'react';
import type { AccountFilters, AccountOrder, AccountRow, ActionResult } from '../../../src/app/types.ts';
import { call } from '../api.ts';
import { dateOf, goTo, money, plural, saveFile, timeOf, useAction, useLoad, useSummary, type Route } from '../hooks.ts';
import { Dialog, GradeMark, LETTERS, Loading, Message, Notes, Pager, RecordLink, SearchBox } from '../ui.tsx';
import { OwnerPicker } from './FieldEditor.tsx';

const PAGE_SIZE = 50;
type Work = 'owner' | 'delete' | 'research';

export function Accounts({ route }: { route: Route }) {
    const { summary } = useSummary();
    const read = (name: string) => route.search.get(name) ?? '';
    const filters: AccountFilters = {
        grade: read('grade'), search: read('search'), ownerId: read('owner'), creatorId: read('creator'), createdDays: Number(read('days')) || null,
        inactiveOwner: read('inactive') === 'true', from: read('from'), to: read('to'), source: read('source'), order: (read('order') || 'worst') as AccountOrder, page: Number(read('page'))
    };
    const { data, error, isLoading, reload } = useLoad(() => call('listAccounts', filters), [route.search.toString(), summary.lastScan]);
    const [selected, setSelected] = useState<Map<string, AccountRow>>(new Map());
    const [work, setWork] = useState<Work | null>(null);
    const [result, setResult] = useState<{ text: string; notes: string[] } | null>(null);
    const action = useAction();

    const show = (change: object) => {
        const now = Object.fromEntries(route.search);
        delete now.page;
        goTo('accounts', { ...now, ...change });
    };
    const letters = filters.grade ? filters.grade.split(',') : [];
    const toggleLetter = (letter: string) => show({ grade: LETTERS.filter((item) => (item === letter) !== letters.includes(item)).join(',') });
    const toggle = (rows: AccountRow[], isOn: boolean) => {
        const next = new Map(selected);
        rows.forEach((row) => (isOn ? next.set(row.id, row) : next.delete(row.id)));
        setSelected(next);
    };
    const download = () => action.run(async () => {
        saveFile('accounts', await call('exportAccounts', filters));
    });
    const finish = async (text: string, notes: string[]) => {
        setWork(null);
        setResult({ text, notes });
        setSelected(new Map());
        await reload();
    };
    const people = [filters.ownerId && 'owner', filters.creatorId && 'creator'].filter(Boolean);
    const allSelected = data !== null && data.rows.length > 0 && data.rows.every((row) => selected.has(row.id));
    return (
        <>
            <div className="heading">
                <h1>Accounts</h1>
                <button type="button" disabled={!data?.total || action.isBusy} onClick={download}>Save this list for a spreadsheet</button>
            </div>
            <div className="filters">
                <SearchBox label="Search by name or website" value={filters.search!} onChange={(search) => show({ search })} />
                <div className="tabs" role="group" aria-label="Grades">
                    {LETTERS.map((letter) => <button key={letter} type="button" aria-pressed={letters.includes(letter)} onClick={() => toggleLetter(letter)}>{letter}</button>)}
                </div>
                <select aria-label="Created" value={filters.createdDays ?? ''} onChange={(event) => show({ days: event.target.value })}>
                    <option value="">Created at any time</option>
                    <option value="7">Created in the last 7 days</option>
                    <option value="30">Created in the last 30 days</option>
                    <option value="90">Created in the last 90 days</option>
                </select>
                <select aria-label="Order" value={filters.order} onChange={(event) => show({ order: event.target.value === 'worst' ? '' : event.target.value })}>
                    <option value="worst">Lowest score first</option>
                    <option value="best">Highest score first</option>
                    <option value="newest">Newest first</option>
                    <option value="name">By name</option>
                </select>
                <label><input type="checkbox" checked={filters.inactiveOwner} onChange={(event) => show({ inactive: event.target.checked })} /> Owner is not active</label>
                {people.length > 0 && <button type="button" onClick={() => show({ owner: '', creator: '' })}>Show all people</button>}
                {data && <span className="total">{plural(data.total, 'account')}</span>}
            </div>
            {filters.from && filters.to && <Message kind="info">Accounts that came together from {timeOf(filters.from)} to {timeOf(filters.to)}. <button type="button" className="link" onClick={() => show({ from: '', to: '', creator: '' })}>Show all accounts</button></Message>}
            {filters.source && <Message kind="info">Accounts with the source {filters.source === '-' ? 'empty' : filters.source}. <button type="button" className="link" onClick={() => show({ source: '' })}>Show all sources</button></Message>}
            {(error || action.error) && <Message>{error ?? action.error}</Message>}
            {result && <Message kind={result.notes.length > 0 ? 'warn' : 'good'}>{result.text}<Notes notes={result.notes} /></Message>}
            {isLoading && !data && <Loading />}
            {data?.total === 0 && <p className="empty">{summary.lastScan ? 'No accounts match these filters.' : 'There are no results yet. Start a scan on the Home page.'}</p>}
            {data && data.total > 0 && (
                <div className="wide">
                    <table className="list">
                        <thead>
                            <tr>
                                <th><input type="checkbox" aria-label="Select all accounts on this page" checked={allSelected} onChange={(event) => toggle(data.rows, event.target.checked)} /></th>
                                <th scope="col">Grade</th><th scope="col">Account</th><th scope="col">Missing</th><th scope="col">Owner</th><th scope="col">Created</th>
                                <th scope="col" className="numeric">Contacts</th><th scope="col" className="numeric">Opportunities</th>
                            </tr>
                        </thead>
                        <tbody>
                            {data.rows.map((row) => (
                                <tr key={row.id} className={selected.has(row.id) ? 'is-selected' : undefined}>
                                    <td><input type="checkbox" aria-label={`Select ${row.name}`} checked={selected.has(row.id)} onChange={(event) => toggle([row], event.target.checked)} /></td>
                                    <td className="nowrap"><GradeMark letter={row.grade} /> <span className="quiet">{row.score}</span></td>
                                    <td><RecordLink id={row.id} name={row.name} />{row.website && <div className="quiet">{row.website}</div>}</td>
                                    <td className="missing">{row.missing || 'Nothing'}</td>
                                    <td className="nowrap">{row.owner}{!row.ownerIsActive && <div className="quiet">Not active</div>}</td>
                                    <td><span className="nowrap">{dateOf(row.created)}</span>{row.creator && <div className="quiet">by {row.creator}</div>}</td>
                                    <td className="numeric">{row.contacts}</td><td className="numeric">{row.opportunities}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {data && <Pager page={filters.page!} size={PAGE_SIZE} total={data.total} onChange={(page) => goTo('accounts', { ...Object.fromEntries(route.search), page: page || null })} />}
            {selected.size > 0 && (
                <div className="merge-bar" role="region" aria-label="Selected accounts">
                    <p><strong>{plural(selected.size, 'account')} selected</strong> <button type="button" className="link" onClick={() => setSelected(new Map())}>Clear</button></p>
                    <button type="button" disabled={selected.size < 2 || selected.size > 3} title="Select two or three accounts" onClick={() => goTo(`merge/Account/${[...selected.keys()].join(',')}`)}>Compare and merge</button>
                    <button type="button" onClick={() => setWork('research')}>Research</button>
                    <button type="button" onClick={() => setWork('owner')}>Change owner</button>
                    <button type="button" onClick={() => setWork('delete')}>Delete</button>
                </div>
            )}
            {work === 'owner' && <OwnerDialog rows={[...selected.values()]} onClose={() => setWork(null)} onDone={finish} />}
            {work === 'delete' && <DeleteDialog rows={[...selected.values()]} onClose={() => setWork(null)} onDone={finish} />}
            {work === 'research' && <ResearchDialog ids={[...selected.keys()]} onClose={() => setWork(null)} />}
        </>
    );
}

interface DialogProps {
    rows: AccountRow[];
    onClose: () => void;
    onDone: (text: string, notes: string[]) => Promise<void>;
}

function OwnerDialog({ rows, onClose, onDone }: DialogProps) {
    const [owner, setOwner] = useState<{ id: string; name: string } | null>(null);
    const action = useAction();
    const save = () => action.run(async () => {
        const { changed, notes }: ActionResult = await call('reassign', rows.map((row) => row.id), owner!.id);
        await onDone(`${owner!.name} owns ${plural(changed, 'more account', 'more accounts')} now.`, notes);
    });
    return (
        <Dialog title={`Change the owner of ${plural(rows.length, 'account')}`} onClose={onClose}>
            <p>Contacts and opportunities keep their owner.</p>
            <OwnerPicker label="New owner" value={owner?.id ?? null} onChange={(id, name) => setOwner(id ? { id, name: name ?? '' } : null)} />
            {action.error && <Message>{action.error}</Message>}
            <div className="buttons">
                <button type="button" onClick={onClose}>Cancel</button>
                <button type="button" className="primary" disabled={!owner || action.isBusy} onClick={save}>Change owner</button>
            </div>
        </Dialog>
    );
}

function DeleteDialog({ rows, onClose, onDone }: DialogProps) {
    const action = useAction();
    const remove = () => action.run(async () => {
        const { changed, notes }: ActionResult = await call('deleteAccounts', rows.map((row) => row.id));
        await onDone(`${plural(changed, 'account is', 'accounts are')} deleted. To restore, use the change log.`, notes);
    });
    return (
        <Dialog title={`Delete ${plural(rows.length, 'account')}?`} onClose={onClose}>
            <ul className="names">{rows.slice(0, 10).map((row) => <li key={row.id}>{row.name}</li>)}{rows.length > 10 && <li>and {rows.length - 10} more</li>}</ul>
            <p>The app deletes an account only if no record of any type is linked to it. It checks this now, and it keeps the other accounts. It can check only the records that you can see in Salesforce.</p>
            {action.error && <Message>{action.error}</Message>}
            <div className="buttons">
                <button type="button" onClick={onClose}>Cancel</button>
                <button type="button" className="danger" disabled={action.isBusy} onClick={remove}>{action.isBusy ? 'Checking and deleting…' : 'Delete'}</button>
            </div>
        </Dialog>
    );
}

function ResearchDialog({ ids, onClose }: { ids: string[]; onClose: () => void }) {
    const [withParent, setWithParent] = useState(false);
    const { data: plan, error } = useLoad(() => call('planResearch', ids, withParent), [withParent]);
    const [limit, setLimit] = useState('');
    const action = useAction();
    const start = () => action.run(async () => {
        await call('startResearch', plan!.accountIds, Number(limit || Math.min(plan!.highestLimit, Math.max(0.1, plan!.estimate * 2))), withParent);
        goTo('research');
    });
    return (
        <Dialog title="Research accounts with Claude" onClose={onClose}>
            {error && <Message>{error}</Message>}
            <label className="option"><input type="checkbox" checked={withParent} onChange={(event) => setWithParent(event.target.checked)} /> Also look for the parent company</label>
            {!plan && !error && <Loading />}
            {plan && (
                <>
                    <p>
                        Claude looks for the empty fields of {plural(plan.accountIds.length, 'account')} on the company website and with one web search. It gets only the company name, the website
                        and the location. You approve each value before the app saves it.
                    </p>
                    <Notes notes={plan.notes} />
                    {plan.accountIds.length > 0 && (
                        <>
                            <p>The estimate is {money(plan.estimate)}. The real cost can be more or less, and it goes to the Claude account of your key.</p>
                            <label className="field">Stop before the cost goes over, in USD
                                <input type="number" min="0.02" step="0.01" max={plan.highestLimit} value={limit || Math.min(plan.highestLimit, Math.max(0.1, plan.estimate * 2)).toFixed(2)} onChange={(event) => setLimit(event.target.value)} />
                            </label>
                        </>
                    )}
                </>
            )}
            {action.error && <Message>{action.error}</Message>}
            <div className="buttons">
                <button type="button" onClick={onClose}>Cancel</button>
                <button type="button" className="primary" disabled={!plan?.accountIds.length || action.isBusy} onClick={start}>Start research</button>
            </div>
        </Dialog>
    );
}
