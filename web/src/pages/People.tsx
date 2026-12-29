import type { LoadRow, PersonRow, SourceRow } from '../../../src/app/types.ts';
import { call } from '../api.ts';
import { goTo, linkTo, timeOf, useLoad, useSummary, type Route } from '../hooks.ts';
import { Loading, Message, Tabs } from '../ui.tsx';

const PERIODS = [{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: '', label: 'All time' }];
type View = 'people' | 'loads' | 'sources';
const VIEWS: { value: View; label: string; text: string }[] = [
    { value: 'people', label: 'People', text: 'Who creates accounts, how good those accounts are now, and who owns them. An import or an integration counts for the user that it signs in with.' },
    { value: 'loads', label: 'Imports', text: 'Groups of 10 or more accounts that one user created with less than a minute between them. A person cannot type that fast, so this is usually an import or an integration. Salesforce does not save the name of the import.' },
    { value: 'sources', label: 'Source field', text: 'The accounts for each value of the Account Source field. This is only as good as the values that people and integrations put in the field.' }
];

export function People({ route }: { route: Route }) {
    const days = route.search.get('days') ?? '';
    const view = VIEWS.find((item) => item.value === route.search.get('view')) ?? VIEWS[0]!;
    const show = (change: object) => goTo('people', { days, view: view.value === 'people' ? '' : view.value, ...change });
    return (
        <>
            <div className="heading">
                <h1>People and sources</h1>
                <Tabs label="Accounts created in" items={PERIODS} value={days} onChange={(value) => show({ days: value })} />
            </div>
            <div className="filters"><Tabs label="View" items={VIEWS} value={view.value} onChange={(value) => show({ view: value === 'people' ? '' : value })} /></div>
            <p>{view.text} A copy is an account that is likely a duplicate of an older account, and that nobody decided about yet.</p>
            {view.value === 'people' && <PeopleTable days={days} />}
            {view.value === 'loads' && <LoadTable days={days} />}
            {view.value === 'sources' && <SourceTable days={days} />}
        </>
    );
}

function useRows<T>(load: (days: number | null) => Promise<T[]>, days: string): { rows: T[]; message: React.ReactNode } {
    const { summary } = useSummary();
    const { data, error } = useLoad(() => load(Number(days) || null), [days, summary.lastScan]);
    return {
        rows: data ?? [],
        message: error
            ? <Message>{error}</Message>
            : !data ? <Loading /> : data.length === 0 ? <p className="empty">{summary.lastScan ? 'There is nothing in this period.' : 'There are no results yet. Start a scan on the Home page.'}</p> : null
    };
}

function PeopleTable({ days }: { days: string }) {
    const { rows, message } = useRows<PersonRow>((period) => call('listPeople', period), days);
    const most = Math.max(1, ...rows.map((person) => person.created));
    return message ?? (
        <div className="wide">
            <table className="list people">
                <thead>
                    <tr>
                        <th scope="col">Person</th><th scope="col">Accounts created</th><th scope="col" className="numeric">Average score</th>
                        <th scope="col" className="numeric">Created with D or F</th><th scope="col" className="numeric">Created copies</th>
                        <th scope="col" className="numeric">Accounts owned</th><th scope="col" className="numeric">Owned with D or F</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((person) => (
                        <tr key={person.id}>
                            <th scope="row">{person.name}{!person.isActive && <span className="quiet"> Not active</span>}</th>
                            <td>
                                <span className="bar-row">
                                    <a href={linkTo('accounts', { creator: person.id, days })}>{person.created.toLocaleString()}</a>
                                    <span className="bar" style={{ width: `${(person.created / most) * 100}%` }}><span style={{ width: `${person.created ? (person.createdPoor / person.created) * 100 : 0}%` }} /></span>
                                </span>
                            </td>
                            <td className="numeric">{person.createdScore ?? ''}</td>
                            <td className="numeric"><Part count={person.createdPoor} total={person.created} link={linkTo('accounts', { creator: person.id, days, grade: 'D,F' })} /></td>
                            <td className="numeric"><Part count={person.createdCopies} total={person.created} /></td>
                            <td className="numeric"><a href={linkTo('accounts', { owner: person.id })}>{person.owned.toLocaleString()}</a></td>
                            <td className="numeric"><Part count={person.ownedPoor} total={person.owned} link={linkTo('accounts', { owner: person.id, grade: 'D,F' })} /></td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function LoadTable({ days }: { days: string }) {
    const { rows, message } = useRows<LoadRow>((period) => call('listLoads', period), days);
    return message ?? (
        <div className="wide">
            <table className="list">
                <thead><tr><th scope="col">Start</th><th scope="col">User</th><TotalHeads /></tr></thead>
                <tbody>
                    {rows.map((row) => {
                        const filters = { creator: row.creatorId, from: row.from, to: row.to };
                        return (
                            <tr key={`${row.creatorId} ${row.from}`}>
                                <th scope="row" className="nowrap">{timeOf(row.from)}</th><td>{row.creator ?? 'Not known'}</td>
                                <Totals row={row} link={linkTo('accounts', filters)} poorLink={linkTo('accounts', { ...filters, grade: 'D,F' })} />
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

function SourceTable({ days }: { days: string }) {
    const { rows, message } = useRows<SourceRow>((period) => call('listSources', period), days);
    return message ?? (
        <div className="wide">
            <table className="list">
                <thead><tr><th scope="col">Account Source</th><TotalHeads /></tr></thead>
                <tbody>
                    {rows.map((row) => {
                        const filters = { source: row.source ?? '-', days };
                        return (
                            <tr key={row.source ?? ''}>
                                <th scope="row">{row.source ?? <span className="blank">Empty</span>}</th>
                                <Totals row={row} link={linkTo('accounts', filters)} poorLink={linkTo('accounts', { ...filters, grade: 'D,F' })} />
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

function TotalHeads() {
    return (
        <>
            <th scope="col" className="numeric">Accounts</th><th scope="col" className="numeric">Average score</th>
            <th scope="col" className="numeric">With D or F</th><th scope="col" className="numeric">Copies</th>
        </>
    );
}

function Totals({ row, link, poorLink }: { row: LoadRow | SourceRow; link: string; poorLink: string }) {
    return (
        <>
            <td className="numeric"><a href={link}>{row.accounts.toLocaleString()}</a></td><td className="numeric">{row.score}</td>
            <td className="numeric"><Part count={row.poor} total={row.accounts} link={poorLink} /></td><td className="numeric"><Part count={row.copies} total={row.accounts} /></td>
        </>
    );
}

function Part({ count, total, link }: { count: number; total: number; link?: string }) {
    return total === 0 ? null : <>{link ? <a href={link}>{count.toLocaleString()}</a> : count.toLocaleString()} <span className="quiet">{Math.round((count / total) * 100)}%</span></>;
}
