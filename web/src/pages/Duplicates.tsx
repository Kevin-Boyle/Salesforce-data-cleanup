import { useState } from 'react';
import type { Pair, PairKind, PairSide, PairStatus } from '../../../src/app/types.ts';
import { call } from '../api.ts';
import { dateOf, goTo, linkTo, plural, useAction, useLoad, useSummary, type Route } from '../hooks.ts';
import { Dialog, GradeMark, Loading, Message, Pager, RecordLink, SearchBox, Tabs } from '../ui.tsx';

const PAGE_SIZE = 25;
const STATUSES: { value: PairStatus; label: string }[] = [
    { value: 'Open', label: 'To decide' }, { value: 'Later', label: 'Later' }, { value: 'Dismissed', label: 'Not duplicates' }, { value: 'Nested', label: 'Parent and part' }
];

const KINDS: { value: PairKind; label: string }[] = [
    { value: 'Account', label: 'Accounts' }, { value: 'Contact', label: 'Contacts' }, { value: 'Lead', label: 'Leads' }, { value: 'LeadMatch', label: 'Leads you already know' }
];

export function Duplicates({ route }: { route: Route }) {
    const { summary, reload: reloadSummary } = useSummary();
    const objectName: PairKind = KINDS.find((item) => item.value === route.path[1])?.value ?? 'Account';
    const isMatch = objectName === 'LeadMatch';
    const exact = isMatch ? 0 : summary.exactPairs[objectName];
    const status = (route.search.get('status') ?? 'Open') as PairStatus;
    const strength = route.search.get('strength') ?? '';
    const search = route.search.get('search') ?? '';
    const page = Number(route.search.get('page') ?? 0);
    const { data, error, isLoading, reload } = useLoad(
        () => call('listPairs', { objectName, status, strength, search, page }), [objectName, status, strength, search, page, summary.lastScan]
    );
    const action = useAction();
    const [nesting, setNesting] = useState<Pair | null>(null);
    const show = (change: object) => goTo(`duplicates/${objectName}`, { status: status === 'Open' ? '' : status, strength, search, ...change });
    const decide = (pair: Pair, next: PairStatus) => action.run(async () => {
        await call('decidePair', pair.id, next);
        await Promise.all([reload(), reloadSummary()]);
    });
    return (
        <>
            <div className="heading">
                <h1>Duplicates</h1>
                <Tabs label="Type of record" value={objectName} onChange={(value) => goTo(`duplicates/${value}`, { strength })}
                    items={KINDS} />
            </div>
            {isMatch && <p>Each of these leads is likely a contact already, or a person at a company that is an account. To convert a lead, open it in Salesforce and select the existing record. A conversion cannot be reversed, so the app does not do it.</p>}
            {exact > 0 && status === 'Open' && <Message kind="info">{plural(exact, 'pair is an exact match', 'pairs are exact matches')}. <a href={linkTo(`exact/${objectName}`)}>Look at them together and approve them</a></Message>}
            <div className="filters">
                <SearchBox label="Search by name" value={search} onChange={(value) => show({ search: value })} />
                <select aria-label="Decision" value={status} onChange={(event) => show({ status: event.target.value === 'Open' ? '' : event.target.value })}>
                    {STATUSES.filter((item) => item.value !== 'Nested' || objectName === 'Account').map((item) => <option key={item.value} value={item.value}>{item.value === 'Dismissed' && isMatch ? 'Not a match' : item.label}</option>)}
                </select>
                <select aria-label="Strength" value={strength} onChange={(event) => show({ strength: event.target.value })}>
                    <option value="">Likely and possible</option>
                    <option value="Likely">Likely only</option>
                    <option value="Possible">Possible only</option>
                </select>
                {data && <span className="total">{plural(data.total, 'pair')}</span>}
            </div>
            {(error || action.error) && <Message>{error ?? action.error}</Message>}
            {isLoading && !data && <Loading />}
            {data?.total === 0 && <p className="empty">{summary.lastScan ? 'No pairs match these filters.' : 'There are no results yet. Start a scan on the Home page.'}</p>}
            <ol className="pairs">
                {data?.rows.map((pair) => (
                    <li key={pair.id} className="pair">
                        <div className="evidence">
                            <span className={`strength strength-${pair.strength.toLowerCase()}`}>{pair.strength} <span className="score">{pair.score}</span></span>
                            <ul>{pair.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
                        </div>
                        <Side side={pair.first} pair={pair} />
                        <Side side={pair.second} pair={pair} />
                        <div className="actions">
                            {!isMatch && <a className="button primary" href={linkTo(`merge/${objectName}/${pair.suggestedId},${pair.suggestedId === pair.first.id ? pair.second.id : pair.first.id}`)}>Compare and merge</a>}
                            {objectName === 'Account' && status !== 'Nested' && <button type="button" onClick={() => setNesting(pair)}>Put one under the other</button>}
                            {status !== 'Dismissed' && status !== 'Nested' && <button type="button" disabled={action.isBusy} onClick={() => decide(pair, 'Dismissed')}>{isMatch ? 'Not a match' : 'Not duplicates'}</button>}
                            {status === 'Open' && <button type="button" disabled={action.isBusy} onClick={() => decide(pair, 'Later')}>Later</button>}
                            {(status === 'Dismissed' || status === 'Later') && <button type="button" disabled={action.isBusy} onClick={() => decide(pair, 'Open')}>Move to To decide</button>}
                        </div>
                    </li>
                ))}
            </ol>
            {data && <Pager page={page} size={PAGE_SIZE} total={data.total} onChange={(next) => show({ page: next || null })} />}
            {nesting && <NestDialog pair={nesting} onClose={() => setNesting(null)} onDone={async () => { setNesting(null); await Promise.all([reload(), reloadSummary()]); }} />}
        </>
    );
}

function Side({ side, pair }: { side: PairSide; pair: Pair }) {
    return (
        <div className="side-card">
            <p className="side-name">{side.grade && <GradeMark letter={side.grade} />}<RecordLink id={side.id} name={side.name} />{pair.first.objectName !== pair.second.objectName && <span className="kind">{side.objectName}</span>}</p>
            {side.detail && <p>{side.detail}</p>}
            {side.contacts !== null && <p>{plural(side.contacts, 'contact')}, {plural(side.opportunities ?? 0, 'opportunity', 'opportunities')}</p>}
            {side.grade && side.parentName && <p>Under {side.parentName}</p>}
            <p className="quiet">Owner {side.owner ?? 'not known'}. Created {dateOf(side.created)}{side.creator && ` by ${side.creator}`}.</p>
            {pair.first.objectName === pair.second.objectName && pair.suggestedId === side.id && <p className="suggested">Suggested to keep. {pair.suggestedReason}</p>}
        </div>
    );
}

function NestDialog({ pair, onClose, onDone }: { pair: Pair; onClose: () => void; onDone: () => Promise<void> }) {
    const [parentId, setParentId] = useState(pair.suggestedId);
    const action = useAction();
    const [parent, child] = parentId === pair.first.id ? [pair.first, pair.second] : [pair.second, pair.first];
    return (
        <Dialog title="Put one account under the other" onClose={onClose}>
            <p>The two accounts stay in Salesforce. One of them becomes the parent of the other.</p>
            <fieldset>
                <legend>Parent account</legend>
                {[pair.first, pair.second].map((side) => (
                    <label key={side.id} className="option">
                        <input type="radio" name="parent" checked={parentId === side.id} onChange={() => setParentId(side.id)} /> {side.name} <span className="quiet">{side.detail}</span>
                    </label>
                ))}
            </fieldset>
            {child.parentName && <Message kind="warn">{child.name} is under {child.parentName} now. This change replaces that parent.</Message>}
            {action.error && <Message>{action.error}</Message>}
            <div className="buttons">
                <button type="button" onClick={onClose}>Cancel</button>
                <button type="button" className="primary" disabled={action.isBusy} onClick={() => action.run(async () => { await call('nest', child.id, parent.id, child.parentId); await onDone(); })}>
                    Put {child.name} under {parent.name}
                </button>
            </div>
        </Dialog>
    );
}
