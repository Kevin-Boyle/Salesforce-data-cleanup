import lwc from '@lwc/rollup-plugin';
import replace from '@rollup/plugin-replace';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import path from 'node:path';

const here = import.meta.dirname;
const data = path.join(here, 'data.js');

/** Sends each Apex import to the sample data. */
const salesforce = {
    name: 'salesforce',
    resolveId(id) {
        if (id === 'preview/data') {
            return data;
        }
        return id.startsWith('@salesforce/apex/') ? `\0${id}` : null;
    },
    load(id) {
        if (id.startsWith('\0@salesforce/apex/')) {
            return `import { api } from 'preview/data'; export default (input) => api.${id.split('.').pop()}(input);`;
        }
        return null;
    },
    // The open-source combobox needs a browser feature that this style mode does not permit.
    transform(code, id) {
        return id.endsWith('baseCombobox.js') ? { code: code.replace('this.attachInternals()', '{ setValidity() {}, setFormValue() {}, states: new Set() }'), map: null } : null;
    }
};

export default {
    input: path.join(here, 'main.js'),
    output: { file: path.join(here, 'dist/app.js'), format: 'iife', inlineDynamicImports: true },
    onwarn(warning, warn) {
        if (!String(warning.message).includes('node_modules')) {
            warn(warning);
        }
    },
    plugins: [
        salesforce,
        lwc({
            rootDir: path.join(here, 'lwcroot'),
            enableDynamicComponents: true,
            disableSyntheticShadowSupport: false,
            modules: [
                { dir: path.join(here, 'modules') },
                { dir: path.join(here, 'lwcroot') },
                { npm: 'lightning-base-components' }
            ]
        }),
        nodeResolve(),
        replace({ 'process.env.NODE_ENV': JSON.stringify('production'), 'import.meta.env.SSR': 'false', preventAssignment: true })
    ]
};
