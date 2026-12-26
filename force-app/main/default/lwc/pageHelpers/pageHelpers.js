import { ShowToastEvent } from 'lightning/platformShowToastEvent';

/** Gets the message from an Apex error or from a JavaScript error. */
export function messageOf(error) {
    if (error && error.body) {
        return Array.isArray(error.body) ? error.body.map((item) => item.message).join(' ') : error.body.message;
    }
    return error && error.message ? error.message : 'Something went wrong. Try again.';
}

export function showResult(component, title, message, variant = 'success') {
    component.dispatchEvent(new ShowToastEvent({ title, message, variant }));
}

export function showDate(value) {
    return value
        ? new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(value))
        : '';
}

export function gradeClass(grade) {
    return `grade grade-${(grade || 'none').toLowerCase()}`;
}

export function recordUrl(recordId) {
    return `/${recordId}`;
}

/** Makes text such as "1 account" or "2 accounts". */
export function countOf(number, singular, plural = `${singular}s`) {
    return `${Number(number).toLocaleString()} ${number === 1 ? singular : plural}`;
}

/** Shows a small amount in US dollars. Research costs less than one cent for each step. */
export function showDollars(value) {
    const amount = Number(value) || 0;
    return `$${amount.toFixed(3).replace(/0$/, '')}`;
}
