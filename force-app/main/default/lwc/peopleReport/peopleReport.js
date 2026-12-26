import { LightningElement } from 'lwc';
import getPeople from '@salesforce/apex/AccountsController.getPeople';
import { messageOf } from 'c/pageHelpers';

/** Shows who creates accounts, how good those accounts are now, and who cleans up. */
export default class PeopleReport extends LightningElement {
    days = '30';
    people = [];
    isLoading = true;
    error;

    dayOptions = [
        { label: 'Last 7 days', value: '7' },
        { label: 'Last 30 days', value: '30' },
        { label: 'Last 90 days', value: '90' }
    ];

    connectedCallback() {
        this.load();
    }

    async load() {
        const { days } = this;
        this.isLoading = true;
        try {
            const people = await getPeople({ days: Number(days) });
            if (days !== this.days) {
                return;
            }
            this.people = [...people].sort((a, b) => b.createdPoor - a.createdPoor || b.created - a.created);
            this.error = undefined;
        } catch (error) {
            this.error = messageOf(error);
        }
        this.isLoading = false;
    }

    get rows() {
        return this.people.map((person) => ({
            ...person,
            average: person.created ? person.averageScore : '',
            hasCreated: person.created > 0
        }));
    }
    get isEmpty() {
        return !this.isLoading && !this.error && this.people.length === 0;
    }

    handleDays(event) {
        this.days = event.detail.value;
        this.load();
    }
    handlePerson(event) {
        const { id, name } = event.currentTarget.dataset;
        this.dispatchEvent(
            new CustomEvent('show', {
                detail: { view: 'accounts', options: { creatorId: id, creatorName: name, createdDays: this.days } }
            })
        );
    }
}
