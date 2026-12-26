import { LightningElement, api } from 'lwc';
import getLinkedRecords from '@salesforce/apex/CleanupController.getLinkedRecords';
import { messageOf, recordUrl } from 'c/pageHelpers';

const MAX_SHOWN = 200;

/**
 * Shows how many linked records each record has. The user can open a list and send one
 * linked record to a record that is not in the merge.
 */
export default class LinkedRecords extends LightningElement {
    @api objectName;
    @api columns = [];
    @api relations = [];
    @api isLoading = false;
    @api redirects = [];
    openKey;
    items = [];
    itemsAreLoading = false;
    error;

    get rows() {
        return this.relations.map((relation) => {
            const key = `${relation.objectName}.${relation.fieldName}`;
            const counts = relation.counts || [];
            const hasMoving = this.columns.some((column, i) => !column.isMaster && counts[i] > 0);
            return {
                key,
                label: relation.label,
                problem: relation.problem,
                counts: this.columns.map((column, i) => ({ key: `${key}-${column.id}`, count: counts[i] })),
                canOpen: hasMoving,
                isOpen: this.openKey === key,
                openLabel: this.openKey === key ? 'Close' : 'Show records',
                canRedirect: relation.canRedirect
            };
        });
    }

    get openItems() {
        return this.items.map((item) => ({
            ...item,
            url: recordUrl(item.id),
            targetId: (this.redirects.find((redirect) => redirect.recordId === item.id) || {}).newParentId
        }));
    }

    get isEmpty() {
        return !this.isLoading && this.relations.length === 0;
    }
    get tableColumns() {
        return this.columns.length + 2;
    }
    get isCapped() {
        return this.items.length >= MAX_SHOWN;
    }

    async handleOpen(event) {
        const { key } = event.currentTarget.dataset;
        if (this.openKey === key) {
            this.openKey = undefined;
            return;
        }
        this.openKey = key;
        this.items = [];
        this.error = undefined;
        this.itemsAreLoading = true;
        const relation = this.relations.find((item) => `${item.objectName}.${item.fieldName}` === key);
        try {
            const lists = await Promise.all(
                this.columns
                    .filter((column, i) => !column.isMaster && relation.counts[i] > 0)
                    .map((column) =>
                        getLinkedRecords({
                            objectName: this.objectName,
                            recordId: column.id,
                            childObject: relation.objectName,
                            childField: relation.fieldName
                        })
                    )
            );
            // The user can open a different list before this one arrives.
            if (this.openKey === key) {
                this.items = lists.flat();
            }
        } catch (error) {
            this.error = messageOf(error);
        } finally {
            this.itemsAreLoading = false;
        }
    }

    handleRedirect(event) {
        const { key, id } = event.target.dataset;
        const [objectName, fieldName] = key.split('.');
        const others = this.redirects.filter(
            (item) => !(item.recordId === id && item.objectName === objectName && item.fieldName === fieldName)
        );
        const newParentId = event.detail.recordId;
        const redirects = newParentId ? [...others, { objectName, fieldName, recordId: id, newParentId }] : others;
        this.dispatchEvent(new CustomEvent('redirects', { detail: redirects }));
    }
}
