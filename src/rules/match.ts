export const LIKELY_SCORE = 70;
export const POSSIBLE_SCORE = 40;

export type Strength = 'Likely' | 'Possible' | 'Weak';

/** The score of a pair of records, and the reasons for the score. */
export class Match {
    score = 0;
    reasons: string[] = [];
    /** True if the records look like a parent company and a part of it. */
    isFamily = false;
    /** True if the evidence is so clear that a person can approve many of these pairs together. */
    isExact = false;

    add(points: number, reason: string): void {
        this.score += points;
        this.reasons.push(reason);
    }

    finish(): this {
        this.score = Math.max(0, Math.min(100, this.score));
        return this;
    }

    get strength(): Strength {
        if (this.score >= LIKELY_SCORE) {
            return 'Likely';
        }
        return this.score >= POSSIBLE_SCORE ? 'Possible' : 'Weak';
    }
}
