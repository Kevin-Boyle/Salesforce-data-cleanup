import { LightningElement, api } from 'lwc';
import getPairs from '@salesforce/apex/CleanupController.getPairs';
import decide from '@salesforce/apex/CleanupController.decide';
import nest from '@salesforce/apex/CleanupController.nest';
import { messageOf, showResult, showDate, gradeClass, recordUrl } from 'c/pageHelpers';

const PAGE_SIZE = 50;

/** Shows pairs of possible duplicates, and lets the user decide what to do with each pair. */
export default class DuplicatePairs extends LightningElement {
    @api canChange = false;
    @api canReview = false;
    currentObject = 'Account';
    status = 'Open';
    pageNumber = 0;
    pairs = [];
    selectedId;
    isLoading = true;
    isBusy = false;
    error;
    requestNumber = 0;

    @api
    get objectName() {
        return this.currentObject;
    }
    set objectName(value) {
        this.currentObject = value || 'Account';
    }

    connectedCallback() {
        this.load();
    }

    objectOptions = [
        { label: 'Accounts', value: 'Account' },
        { label: 'Contacts', value: 'Contact' }
    ];
    statusOptions = [
        { label: 'To review', value: 'Open' },
        { label: 'Later', value: 'Later' },
        { label: 'Not duplicates', value: 'Dismissed' },
        { label: 'Under a parent', value: 'Nested' }
    ];

    async load() {
        // If the user changes a filter quickly, only the last answer counts.
        this.requestNumber += 1;
        const request = this.requestNumber;
        this.isLoading = true;
        try {
            const pairs = await getPairs({
                objectType: this.currentObject,
                status: this.status,
                pageNumber: this.pageNumber
            });
            if (request !== this.requestNumber) {
                return;
            }
            this.pairs = pairs;
            this.selectedId = pairs.length ? pairs[0].id : undefined;
            this.error = undefined;
        } catch (error) {
            if (request === this.requestNumber) {
                this.error = messageOf(error);
            }
        } finally {
            if (request === this.requestNumber) {
                this.isLoading = false;
            }
        }
    }

    get rows() {
        return this.pairs.map((pair) => ({
            ...pair,
            className: pair.id === this.selectedId ? 'row row-current' : 'row',
            isCurrent: pair.id === this.selectedId ? 'true' : 'false',
            strengthClass: pair.strength === 'Likely' ? 'strength strength-likely' : 'strength'
        }));
    }

    get selected() {
        const pair = this.pairs.find((item) => item.id === this.selectedId);
        if (!pair) {
            return undefined;
        }
        return {
            ...pair,
            sides: [pair.first, pair.second].map((side) => ({
                ...side,
                url: recordUrl(side.id),
                created: showDate(side.created),
                gradeClass: gradeClass(side.grade),
                isSuggested: side.id === pair.suggestedId,
                otherName: side.id === pair.first.id ? pair.second.name : pair.first.name,
                underLabel: `Put this under ${side.id === pair.first.id ? pair.second.name : pair.first.name}`
            }))
        };
    }

    get isEmpty() {
        return !this.isLoading && !this.error && this.pairs.length === 0;
    }
    get isAccount() {
        return this.currentObject === 'Account';
    }
    get isOpen() {
        return this.status === 'Open';
    }
    get cannotChange() {
        return !this.canChange || this.isBusy;
    }
    get cannotDecide() {
        return !this.canReview || this.isBusy;
    }
    get isFirstPage() {
        return this.pageNumber === 0;
    }
    get isLastPage() {
        return this.pairs.length < PAGE_SIZE;
    }
    get showPager() {
        return !this.isFirstPage || !this.isLastPage;
    }
    get pageLabel() {
        return `Page ${this.pageNumber + 1}`;
    }

    handleObject(event) {
        this.currentObject = event.detail.value;
        this.pageNumber = 0;
        this.load();
    }
    handleStatus(event) {
        this.status = event.detail.value;
        this.pageNumber = 0;
        this.load();
    }
    handleSelect(event) {
        this.selectedId = event.currentTarget.dataset.id;
    }
    handlePrevious() {
        this.pageNumber -= 1;
        this.load();
    }
    handleNext() {
        this.pageNumber += 1;
        this.load();
    }

    handleMerge() {
        const pair = this.selected;
        this.dispatchEvent(
            new CustomEvent('show', {
                detail: {
                    view: 'merge',
                    options: {
                        objectName: this.currentObject,
                        recordIds: [pair.first.id, pair.second.id],
                        suggestedId: pair.suggestedId
                    }
                }
            })
        );
    }

    handleNest(event) {
        const child = this.selected.sides.find((side) => side.id === event.currentTarget.dataset.id);
        const parent = this.selected.sides.find((side) => side.id !== child.id);
        this.finish(
            () => nest({ childId: child.id, parentId: parent.id, currentParentId: child.parentId || null }),
            `${child.name} is now under ${parent.name}.`
        );
    }
    handleDismiss() {
        this.finish(() => decide({ pairId: this.selectedId, status: 'Dismissed' }), 'The pair is marked as not duplicates.');
    }
    handleLater() {
        this.finish(() => decide({ pairId: this.selectedId, status: 'Later' }), 'The pair is in the Later list.');
    }
    handleReopen() {
        this.finish(() => decide({ pairId: this.selectedId, status: 'Open' }), 'The pair is back in the review list.');
    }

    async finish(action, message) {
        const id = this.selectedId;
        this.isBusy = true;
        try {
            await action();
            const position = this.pairs.findIndex((pair) => pair.id === id);
            this.pairs = this.pairs.filter((pair) => pair.id !== id);
            const next = this.pairs[Math.min(position, this.pairs.length - 1)];
            this.selectedId = next ? next.id : undefined;
            showResult(this, 'Saved', message);
            this.dispatchEvent(new CustomEvent('changed'));
            if (!next) {
                this.pageNumber = 0;
                this.load();
            }
        } catch (error) {
            showResult(this, 'Nothing was changed', messageOf(error), 'error');
        } finally {
            this.isBusy = false;
        }
    }
}
