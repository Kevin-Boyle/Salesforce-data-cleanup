import { LightningElement, api } from 'lwc';
import { recordsOf } from 'preview/data';

/** A simple replacement for the Salesforce record picker, which is not available outside an org. */
export default class RecordPicker extends LightningElement {
    @api label;
    @api variant;
    @api objectApiName;
    @api value;

    get options() {
        return [
            { label: '(none)', value: '', selected: !this.value },
            ...recordsOf(this.objectApiName).map((item) => ({ ...item, selected: item.value === this.value }))
        ];
    }
    get labelClass() {
        return this.variant === 'label-hidden' ? 'slds-assistive-text' : '';
    }
    handleChange(event) {
        this.dispatchEvent(new CustomEvent('change', { detail: { recordId: event.target.value || null } }));
    }
}
