import { useState } from 'react';
import type { CheckMatch, CheckResult, CheckRow } from '../../../src/app/types.ts';
import { CHECK_COLUMNS, decodeText, guessColumns, makeCsv, parseCsv, type CheckColumn, type CheckKind } from '../../../src/rules/csv.ts';
import { call } from '../api.ts';
import { ageOf, linkTo, plural, saveFile, useAction, useSummary } from '../hooks.ts';
import { Message, Pager, RecordLink, Tabs } from '../ui.tsx';

const PAGE_SIZE = 50;
const LABELS: Record<CheckColumn, string> = {
    company: 'Company', fullName: 'Full name', firstName: 'First name', lastName: 'Last name', email: 'Email', title: 'Job title',
    website: 'Website', phone: 'Phone', linkedIn: 'LinkedIn page', city: 'City', country: 'Country'
};
const STATUS = { Likely: 'Likely in Salesforce', Possible: 'Possibly in Salesforce', New: 'New' };

/** Compares one typed record, or a file, with the last scan. It changes nothing in Salesforce. */
export function Check() {
    const { summary } = useSummary();
    const [kind, setKind] = useState<CheckKind>('Account');
    return (
        <>
            <div className="heading">
                <h1>Check new records</h1>
                <Tabs label="Type of record" value={kind} onChange={setKind} items={[{ value: 'Account', label: 'Companies' }, { value: 'Person', label: 'People' }]} />
            </div>
            <p>
                Look for a company or a person before you add them to Salesforce. {summary.lastScan ? `The check compares with the scan of ${ageOf(summary.lastScan)}, so it does not find newer records.` : 'Start a scan on the Home page first.'}
                {' '}The check does not change anything, and the file stays on this computer.
            </p>
            <OneRecord key={`one ${kind}`} kind={kind} />
            <FromFile key={`file ${kind}`} kind={kind} />
        </>
    );
}

function OneRecord({ kind }: { kind: CheckKind }) {
    const [row, setRow] = useState<CheckRow>({});
    const [result, setResult] = useState<CheckResult | null>(null);
    const action = useAction();
    const columns = CHECK_COLUMNS[kind].filter((column) => column !== 'fullName' && !(kind === 'Person' && ['website', 'city', 'country'].includes(column)));
    const isEmpty = columns.every((column) => !row[column]?.trim());
    return (
        <section>
            <h2>Check one {kind === 'Account' ? 'company' : 'person'}</h2>
            <form className="check-form" onSubmit={(event) => {
                event.preventDefault();
                void action.run(async () => setResult((await call('checkRows', kind, [row]))[0]!));
            }}>
                {columns.map((column) => (
                    <label key={column} className="field">{LABELS[column]}
                        <input value={row[column] ?? ''} onChange={(event) => { setRow({ ...row, [column]: event.target.value }); setResult(null); }} />
                    </label>
                ))}
                <div className="buttons"><button type="submit" className="primary" disabled={isEmpty || action.isBusy}>Check</button></div>
            </form>
            {action.error && <Message>{action.error}</Message>}
            {result && (
                <Message kind={result.status === 'New' ? 'good' : 'warn'}>
                    {result.status === 'New' ? 'The app found no record like this one.' : `This ${kind === 'Account' ? 'company' : 'person'} is ${result.status === 'Likely' ? 'likely' : 'possibly'} in Salesforce already.`}
                </Message>
            )}
            {result && <Matches result={result} />}
        </section>
    );
}

function Matches({ result }: { result: CheckResult }) {
    return (
        <ul className="matches">
            {result.matches.map((match) => <MatchLine key={match.record.id} match={match} />)}
            {result.account && <MatchLine match={result.account} label="The company is an account" />}
        </ul>
    );
}

function MatchLine({ match, label }: { match: CheckMatch; label?: string }) {
    const { record } = match;
    return (
        <li>
            <RecordLink id={record.id} name={record.name} /><span className="kind">{label ?? record.objectName}</span> <span className="quiet">{record.detail}{record.owner && `. Owner ${record.owner}`}</span>
            <div className="quiet">{match.reasons.join('. ')}</div>
        </li>
    );
}

interface Table {
    name: string;
    header: string[];
    lines: string[][];
}

function FromFile({ kind }: { kind: CheckKind }) {
    const { org } = useSummary().summary;
    const [table, setTable] = useState<Table | null>(null);
    const [columns, setColumns] = useState<Partial<Record<CheckColumn, number>>>({});
    const [results, setResults] = useState<CheckResult[] | null>(null);
    const [shown, setShown] = useState<'all' | CheckResult['status']>('all');
    const [page, setPage] = useState(0);
    const action = useAction();
    const open = (file: File | undefined) => action.run(async () => {
        setTable(null);
        setResults(null);
        if (!file) {
            return;
        }
        const [header, ...lines] = parseCsv(decodeText(await file.arrayBuffer()));
        if (!header || lines.length === 0) {
            throw new Error('The file has no rows. The first line must have the names of the columns.');
        }
        setTable({ name: file.name.replace(/\.[^.]*$/, ''), header, lines });
        setColumns(guessColumns(kind, header));
    });
    const check = () => action.run(async () => {
        const rows = table!.lines.map((line) => Object.fromEntries(CHECK_COLUMNS[kind].flatMap((column) => {
            const value = columns[column] === undefined ? '' : line[columns[column]!];
            return value ? [[column, value]] : [];
        })) as CheckRow);
        setResults(await call('checkRows', kind, rows));
        setShown('all');
        setPage(0);
    });
    const isNew = (result: CheckResult) => result.status === 'New' && result.sameAs === null;
    const saveAll = () => saveFile(`${table!.name}-checked`, makeCsv([
        [...table!.header, 'Check result', 'Same as row', 'Record', 'Score', 'Reasons', 'Link', 'Account of the company', 'Link to the account'],
        ...table!.lines.map((line, i) => {
            const { status, matches: [best], account, sameAs } = results![i]!;
            const link = (match: CheckMatch | null | undefined) => (match ? `${org.url}/${match.record.id}` : '');
            return [...table!.header.map((_, column) => line[column] ?? ''), STATUS[status], sameAs === null ? '' : sameAs + 2, best?.record.name, best?.score, best?.reasons.join('. '), link(best), account?.record.name, link(account)];
        })
    ]));
    const saveNew = () => saveFile(`${table!.name}-new`, makeCsv([table!.header, ...table!.lines.filter((_, i) => isNew(results![i]!))]));
    const hasColumns = kind === 'Account' ? columns.company !== undefined || columns.website !== undefined : columns.email !== undefined || columns.lastName !== undefined || columns.fullName !== undefined;
    const rows = results?.map((result, position) => ({ result, position })).filter(({ result }) => shown === 'all' || result.status === shown) ?? [];
    const title = (position: number) => {
        const line = table!.lines[position]!;
        const value = (column: CheckColumn) => (columns[column] === undefined ? '' : (line[columns[column]!] ?? ''));
        return kind === 'Account' ? value('company') || value('website') : value('fullName') || `${value('firstName')} ${value('lastName')}`.trim() || value('email');
    };
    return (
        <section>
            <h2>Check a file before you import it</h2>
            <p className="quiet">Use a CSV file with up to 5,000 rows. In Excel, select Save As, and then CSV. The first line must have the names of the columns.</p>
            <input type="file" accept=".csv,.txt,.tsv,text/csv" aria-label="File to check" onChange={(event) => void open(event.target.files?.[0])} />
            {action.error && <Message>{action.error}</Message>}
            {table && (
                <>
                    <p className="file-size">{plural(table.lines.length, 'row')}. Make sure that each column is correct:</p>
                    <div className="check-form">
                        {CHECK_COLUMNS[kind].map((column) => (
                            <label key={column} className="field">{LABELS[column]}
                                <select value={columns[column] ?? ''} onChange={(event) => { setColumns({ ...columns, [column]: event.target.value === '' ? undefined : Number(event.target.value) }); setResults(null); }}>
                                    <option value="">Not in the file</option>
                                    {table.header.map((name, i) => <option key={i} value={i}>{name || `Column ${i + 1}`}</option>)}
                                </select>
                            </label>
                        ))}
                        <div className="buttons"><button type="button" className="primary" disabled={!hasColumns || action.isBusy} onClick={check}>{action.isBusy ? 'Checking…' : `Check ${plural(table.lines.length, 'row')}`}</button></div>
                    </div>
                    {!hasColumns && <p className="quiet">{kind === 'Account' ? 'Select the column with the company or the website.' : 'Select the column with the name or the email.'}</p>}
                </>
            )}
            {results && (
                <>
                    <div className="filters">
                        <Tabs label="Result" value={shown} onChange={(value) => { setShown(value); setPage(0); }} items={[
                            { value: 'all', label: `All (${results.length})` },
                            ...(['Likely', 'Possible', 'New'] as const).map((status) => ({ value: status, label: `${STATUS[status]} (${results.filter((item) => item.status === status).length})` }))
                        ]} />
                        <button type="button" onClick={saveAll}>Save the file with the results</button>
                        <button type="button" disabled={!results.some(isNew)} onClick={saveNew}>Save only the {plural(results.filter(isNew).length, 'new row')}</button>
                    </div>
                    <div className="wide">
                        <table className="list">
                            <thead><tr><th scope="col" className="numeric">Row</th><th scope="col">In the file</th><th scope="col">Result</th><th scope="col">In Salesforce</th></tr></thead>
                            <tbody>
                                {rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(({ result, position }) => (
                                    <tr key={position}>
                                        <td className="numeric">{position + 2}</td>
                                        <th scope="row">{title(position)}</th>
                                        <td><span className={`strength-${result.status.toLowerCase()}`}>{STATUS[result.status]}</span>{result.sameAs !== null && <div className="quiet">Likely the same as row {result.sameAs + 2}</div>}</td>
                                        <td><Matches result={result} /></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <Pager page={page} size={PAGE_SIZE} total={rows.length} onChange={setPage} />
                    {kind === 'Account' && results.some((item) => item.status !== 'New') && <p className="quiet">To find duplicates that are in Salesforce now, open <a href={linkTo('duplicates/Account')}>Duplicates</a>.</p>}
                </>
            )}
        </section>
    );
}
