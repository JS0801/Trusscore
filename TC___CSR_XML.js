/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 *
 * Trusscore - adds a "Customs XML" button on the CSR (view mode).
 * Deploy this on the CSR record type.
 * Script ID     : customscript_tc_csr_customs_xml_sl
 * Deployment ID : customdeploy_tc_csr_customs_xml_sl
 */
define(['N/url', 'N/log'], (url, log) => {

    const beforeLoad = (context) => {
        if (context.type !== context.UserEventType.VIEW) return;
        try {
            const rec = context.newRecord;
            const link = url.resolveScript({
                scriptId: 'customscript_tc_csr_customs_xml_ue',      // Suitelet's script ID in this account
                deploymentId: 'customdeploy_tc_csr_customs_xml_ue',  // Suitelet's deployment ID in this account
                params: { recid: rec.id, rectype: rec.type }
            });
            context.form.addButton({
                id: 'custpage_tc_customs_xml',
                label: 'Customs XML',
                functionName: `window.open('${link.replace(/'/g, "\\'")}', '_blank')`
            });
        } catch (e) {
            log.error({ title: 'Customs XML button', details: e });
        }
    };

    return { beforeLoad };
});