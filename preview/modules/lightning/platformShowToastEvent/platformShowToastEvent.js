/** Replaces the Salesforce message event. The preview page listens for it. */
export class ShowToastEvent extends CustomEvent {
    constructor(detail) {
        super('previewtoast', { detail, bubbles: true, composed: true });
    }
}
