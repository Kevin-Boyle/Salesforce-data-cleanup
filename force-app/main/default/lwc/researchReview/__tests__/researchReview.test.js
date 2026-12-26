import { createElement } from 'lwc';
import ResearchReview from 'c/researchReview';
import getLatestRun from '@salesforce/apex/ResearchController.getLatestRun';
import getResearch from '@salesforce/apex/ResearchController.getResearch';
import approveValues from '@salesforce/apex/ResearchController.approveValues';

jest.mock('@salesforce/apex/ResearchController.getLatestRun', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/ResearchController.getResearch', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/ResearchController.approveValues', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/ResearchController.rejectValues', () => ({ default: jest.fn() }), { virtual: true });
jest.mock('@salesforce/apex/ResearchController.stopResearch', () => ({ default: jest.fn() }), { virtual: true });

const settle = async () => {
    for (let i = 0; i < 6; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
    }
};
const value = (id, more) => ({
    id, fieldName: id, label: id, type: 'STRING', found: 'Leeds', value: 'Leeds', current: null,
    sourceUrl: 'https://www.acme.example/about', quote: 'We are in Leeds', quoteChecked: true, foundOn: '2026-12-26T00:00:00Z', ...more
});

async function show(values) {
    getLatestRun.mockResolvedValue(null);
    getResearch.mockResolvedValue({ total: 1, accounts: [{ id: 'r1', accountId: '001A', name: 'Acme', values }] });
    const element = createElement('c-research-review', { is: ResearchReview });
    element.canChange = true;
    element.canReview = true;
    document.body.appendChild(element);
    await settle();
    return element.shadowRoot;
}
const button = (root, label) => [...root.querySelectorAll('lightning-button')].find((item) => item.label === label);

describe('c-research-review', () => {
    afterEach(() => {
        document.body.innerHTML = '';
        jest.clearAllMocks();
    });

    it('selects only values for empty fields', async () => {
        const root = await show([value('BillingCity'), value('Industry', { current: 'Retail' }), value('NumberOfEmployees', { value: null, found: '201-500' })]);
        expect([...root.querySelectorAll('input[type=checkbox]')].map((item) => item.checked)).toEqual([true, false, false]);
        approveValues.mockResolvedValue(undefined);
        button(root, 'Save selected values').click();
        await settle();
        expect(approveValues).toHaveBeenCalledWith({ researchId: 'r1', decisions: [{ valueId: 'BillingCity', value: 'Leeds', current: null }] });
    });

    it('sends the value that the user typed', async () => {
        const root = await show([value('NumberOfEmployees', { value: null, found: '201-500' })]);
        expect(button(root, 'Save selected values').disabled).toBe(true);
        root.querySelector('lightning-input').dispatchEvent(new CustomEvent('change', { detail: { value: '300' } }));
        await settle();
        approveValues.mockResolvedValue(undefined);
        button(root, 'Save selected values').click();
        await settle();
        expect(approveValues.mock.calls[0][0].decisions).toEqual([{ valueId: 'NumberOfEmployees', value: '300', current: null }]);
    });

    it('makes a link only from a web address', async () => {
        // eslint-disable-next-line no-script-url
        const root = await show([value('BillingCity', { sourceUrl: 'javascript:alert(1)' })]);
        expect(root.querySelector('.source a')).toBeNull();
    });
});
