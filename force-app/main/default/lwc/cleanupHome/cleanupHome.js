import { LightningElement, api } from 'lwc';
import startScan from '@salesforce/apex/CleanupController.startScan';
import { messageOf, showResult, showDate, gradeClass } from 'c/pageHelpers';

const GRADES = ['A', 'B', 'C', 'D', 'F'];

/** Shows what needs attention, and starts a scan. */
export default class CleanupHome extends LightningElement {
    @api summary;
    isStarting = false;

    get tiles() {
        const { likelyAccounts, likelyContacts, newAccounts7, newAccounts30 } = this.summary;
        return [
            { key: 'a', count: likelyAccounts, label: 'likely duplicate account pairs', view: 'duplicates', object: 'Account' },
            { key: 'c', count: likelyContacts, label: 'likely duplicate contact pairs', view: 'duplicates', object: 'Contact' },
            { key: '7', count: newAccounts7, label: 'accounts created in the last 7 days', view: 'accounts', days: 7 },
            { key: '30', count: newAccounts30, label: 'accounts created in the last 30 days', view: 'accounts', days: 30 }
        ].map((item) => ({ ...item, count: Number(item.count).toLocaleString() }));
    }

    get grades() {
        const counts = GRADES.map((grade) => (this.summary.grades || {})[grade] || 0);
        const largest = Math.max(1, ...counts);
        return GRADES.map((grade, index) => ({
            grade,
            count: counts[index].toLocaleString(),
            className: gradeClass(grade),
            barStyle: `width: ${Math.round((counts[index] / largest) * 100)}%`
        }));
    }

    get scanText() {
        if (this.summary.scanIsRunning) {
            return 'A scan is running now.';
        }
        return this.summary.lastScan ? `Last scan: ${showDate(this.summary.lastScan)}` : 'No scan has run yet.';
    }

    get cannotScan() {
        return this.isStarting || this.summary.scanIsRunning || !this.summary.canAdminister;
    }

    handleTile(event) {
        const { view, object, days } = event.currentTarget.dataset;
        this.go(view, view === 'accounts' ? { createdDays: Number(days) } : { objectName: object });
    }

    handleGrade(event) {
        this.go('accounts', { grade: event.currentTarget.dataset.grade });
    }

    go(view, options) {
        this.dispatchEvent(new CustomEvent('show', { detail: { view, options } }));
    }

    async handleScan() {
        this.isStarting = true;
        try {
            await startScan();
            showResult(this, 'Scan started', 'New results appear here when the scan is complete.');
            this.dispatchEvent(new CustomEvent('changed'));
        } catch (error) {
            showResult(this, 'The scan did not start', messageOf(error), 'error');
        } finally {
            this.isStarting = false;
        }
    }
}
