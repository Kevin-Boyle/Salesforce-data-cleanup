import { useEffect, useState } from 'react';
import type { ResearchedAccount, ResearchValue } from '../../../src/app/types.ts';
import { call } from '../api.ts';
import { ageOf, goTo, linkTo, money, plural, useAction, useLoad, useSummary, type Route } from '../hooks.ts';
import { Loading, Message, Notes, Pager, RecordLink } from '../ui.tsx';
import { FieldEditor } from './FieldEditor.tsx';

const PAGE_SIZE = 20;

export function Research({ route }: { route: Route }) {
    const { summary, reload: reloadSummary } = useSummary();
    const page = Number(route.search.get('page') ?? 0);
    const runs = useLoad(() => call('listRuns'), []);
    const run = runs.data?.[0];
    const isRunning = run?.status === 'Running';
    const review = useLoad(() => call('listResearch', page), [page, run?.completed, run?.status]);
    const { reload: reloadRuns } = runs;
    const action = useAction();
    useEffect(() => {
        if (isRunning) {
            const timer = setInterval(() => { void reloadRuns(); }, 1000);
            return () => clearInterval(timer);
        }
        void reloadSummary();
        return undefined;
    }, [isRunning, reloadRuns, reloadSummary]);
    const refresh = async () => { await Promise.all([review.reload(), reloadSummary()]); };
    const hasNothing = review.data?.total === 0 && !isRunning;
    return (
        <>
            <div className="heading"><h1>Research</h1></div>
            {(runs.error || action.error) && <Message>{runs.error ?? action.error}</Message>}
            {run && (
                <div className={isRunning ? 'progress' : 'run'} role="status">
                    <span>
                        {isRunning ? 'Research is in progress' : `Last run ${ageOf(run.started)}: ${run.status.toLowerCase()}`}. {run.completed} of {plural(run.accounts, 'account')} done.
                        {' '}Cost {money(run.cost)} of a limit of {money(run.limit)}.
                    </span>
                    {isRunning && <progress max={run.accounts} value={run.completed} />}
                    {isRunning && <button type="button" onClick={() => action.run(async () => { await call('stopResearch', run.id); await reloadRuns(); })}>Stop</button>}
                    {run.message && <p>{run.message}</p>}
                    <Notes notes={run.notes} />
                </div>
            )}
            {review.error && <Message>{review.error}</Message>}
            {review.isLoading && !review.data && <Loading />}
            {hasNothing && (
                <p className="empty">
                    {summary.toApprove === 0 && 'There are no values to approve. '}
                    To start, <a href={linkTo('accounts', { grade: 'D,F' })}>open the accounts with a low grade</a>, select some, and select Research.
                </p>
            )}
            {review.data?.rows.map((account) => <ReviewCard key={account.id} account={account} onDone={refresh} />)}
            {review.data && <Pager page={page} size={PAGE_SIZE} total={review.data.total} onChange={(next) => goTo('research', { page: next || null })} />}
        </>
    );
}

function ReviewCard({ account, onDone }: { account: ResearchedAccount; onDone: () => Promise<void> }) {
    const { summary } = useSummary();
    const [chosen, setChosen] = useState<Record<number, string>>({});
    const [picked, setPicked] = useState<Record<string, string>>({});
    const [skipped, setSkipped] = useState<Set<number>>(new Set());
    const action = useAction();
    const valueOf = (value: ResearchValue) => chosen[value.id] ?? value.value ?? '';
    // A value that a person must choose starts without a check mark.
    const isOn = (value: ResearchValue) => !skipped.has(value.id) && valueOf(value) !== '';
    const selected = account.values.filter(isOn);
    const approve = () => action.run(async () => {
        await call('approveResearch', account.id, selected.map((value) => ({ valueId: value.id, value: valueOf(value), current: value.current })));
        await onDone();
    });
    const reject = () => action.run(async () => {
        await call('rejectResearch', account.id, account.values.map((value) => value.id));
        await onDone();
    });
    return (
        <section className="review">
            <h2><RecordLink id={account.accountId} name={account.name} /></h2>
            {account.message && <p className="quiet">{account.message}</p>}
            <div className="wide">
                <table className="list">
                    <thead><tr><th scope="col">Save</th><th scope="col">Field</th><th scope="col">Now</th><th scope="col">New value</th><th scope="col">Source</th></tr></thead>
                    <tbody>
                        {account.values.map((value) => (
                            <tr key={value.id}>
                                <td><input type="checkbox" aria-label={`Save ${value.label}`} checked={isOn(value)} disabled={valueOf(value) === ''}
                                    onChange={(event) => { const next = new Set(skipped); if (event.target.checked) { next.delete(value.id); } else { next.add(value.id); } setSkipped(next); }} /></td>
                                <th scope="row">{value.label}</th>
                                <td>{(value.current && (value.names[value.current] ?? value.current)) ?? <span className="blank">Empty</span>}</td>
                                <td>
                                    <FieldEditor field={{ label: `New value for ${value.label}`, type: value.type, choices: value.choices, maxLength: 0, lookupObject: value.lookupObject }} value={valueOf(value)}
                                        onChange={(text, name) => { setChosen({ ...chosen, [value.id]: text ?? '' }); if (text && name) { setPicked({ ...picked, [text]: name }); } }} />
                                    {value.lookupObject && valueOf(value) && <p>{picked[valueOf(value)] ?? value.names[valueOf(value)] ?? valueOf(value)}</p>}
                                    {value.value === null && <p className="quiet">The source says {value.found}. {value.lookupObject ? 'The app found no account with this name. Look for the account, or leave this.' : 'Enter the value to save.'}</p>}
                                </td>
                                <td className="source">
                                    <q>{value.quote}</q>
                                    {value.sourceUrl && <a href={/^https?:\/\//.test(value.sourceUrl) ? value.sourceUrl : undefined} target="_blank" rel="noreferrer">{value.sourceUrl.replace(/^https?:\/\/(www\.)?/, '')}</a>}
                                    {!value.quoteChecked && <span className="quiet">The app could not check this quote. Open the source to check it.</span>}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            {action.error && <Message>{action.error} <button type="button" onClick={() => void onDone()}>Load again</button></Message>}
            <div className="buttons">
                <button type="button" disabled={action.isBusy} onClick={reject}>Reject all</button>
                <button type="button" className="primary" disabled={selected.length === 0 || action.isBusy || !summary.changesEnabled} onClick={approve}>Save {plural(selected.length, 'value')}</button>
            </div>
        </section>
    );
}
