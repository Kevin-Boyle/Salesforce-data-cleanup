import { LightningElement, api } from 'lwc';
import getLog from '@salesforce/apex/CleanupController.getLog';
import restoreMerge from '@salesforce/apex/CleanupController.restoreMerge';
import { messageOf, showResult, recordUrl } from 'c/pageHelpers';

// Salesforce keeps removed records for this time. Changed values have no time limit.
const RESTORE_DAYS = 15;
const DAY = 24 * 60 * 60 * 1000;

/** Shows each change that people made with the app, and restores merges, deletions and researched values. */
export default class ChangeLog extends LightningElement {
    @api canChange = false;
    entries = [];
    isLoading = true;
    isBusy = false;
    confirmId;
    notes = [];
    error;

    connectedCallback() {
        this.load();
    }

    async load() {
        this.isLoading = true;
        try {
            this.entries = await getLog();
            this.error = undefined;
        } catch (error) {
            this.error = messageOf(error);
        }
        this.isLoading = false;
    }

    get rows() {
        return this.entries.map((entry) => {
            const age = Date.now() - new Date(entry.CreatedDate).getTime();
            const canRestore =
                ['Merge', 'Delete', 'Update'].includes(entry.Action__c) &&
                ['Completed', 'Check'].includes(entry.Status__c) &&
                (entry.Action__c === 'Update' || age < RESTORE_DAYS * DAY);
            return {
                id: entry.Id,
                url: recordUrl(entry.Id),
                when: new Date(entry.CreatedDate).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }),
                person: entry.CreatedBy.Name,
                summary: entry.Summary__c,
                status: entry.Status__c === 'Check' ? 'Completed, please check' : entry.Status__c,
                canRestore: canRestore && this.confirmId !== entry.Id,
                isConfirming: this.confirmId === entry.Id,
                confirmText:
                    entry.Action__c === 'Update'
                        ? 'This puts back the values from before this change. A field that changed again later stays as it is.'
                        : 'This brings back the removed records and moves their linked records back. Changes that people made after this stay as they are.'
            };
        });
    }
    get cannotRestore() {
        return !this.canChange || this.isBusy;
    }
    get isEmpty() {
        return !this.isLoading && !this.error && this.entries.length === 0;
    }

    handleAsk(event) {
        this.confirmId = event.currentTarget.dataset.id;
    }
    handleCancel() {
        this.confirmId = undefined;
    }

    async handleRestore() {
        this.isBusy = true;
        try {
            const result = await restoreMerge({ logId: this.confirmId });
            this.notes = result.notes;
            if (result.success) {
                showResult(this, 'Restored', 'The change is undone.', result.notes.length ? 'warning' : 'success');
            }
            this.confirmId = undefined;
            this.dispatchEvent(new CustomEvent('changed'));
            await this.load();
        } catch (error) {
            showResult(this, 'Nothing was changed', messageOf(error), 'error');
        } finally {
            this.isBusy = false;
        }
    }
}
