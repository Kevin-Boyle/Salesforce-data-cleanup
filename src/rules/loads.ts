/** Finds groups of records that one user created faster than a person can type them. */

/** The smallest group that the app shows, and the longest time between two records of one group. */
export const MIN_LOAD = 10;
const MAX_GAP = 60_000;

export interface Created {
    creatorId: string;
    /** The time as text, in the form that toISOString() makes. */
    created: string;
}

export interface Load<T> {
    creatorId: string;
    from: string;
    to: string;
    records: T[];
}

/** @param records in the order of the creator, and then of the time */
export function findLoads<T extends Created>(records: T[]): Load<T>[] {
    const loads: Load<T>[] = [];
    let group: T[] = [];
    const close = () => {
        if (group.length >= MIN_LOAD) {
            loads.push({ creatorId: group[0]!.creatorId, from: group[0]!.created, to: group.at(-1)!.created, records: group });
        }
        group = [];
    };
    for (const record of records) {
        const last = group.at(-1);
        if (last && (last.creatorId !== record.creatorId || Date.parse(record.created) - Date.parse(last.created) > MAX_GAP)) {
            close();
        }
        group.push(record);
    }
    close();
    return loads;
}
