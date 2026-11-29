/**
 * Adds a "Print Shipping Label" button to Transfer Orders.
 * Opens the Label Request Suitelet in mode=transfer with CSR pre-filled.
 *
 * Deploy to: Transfer Order, beforeLoad only, View mode
 * Roles: Warehouse / Shipping / Administrator
 *
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 */
define(['N/url', 'N/runtime', 'N/log'], function (url, runtime, log) {

  // ── Update these to match your environment ──
  const SUITELET_SCRIPT_ID = 'customscript_tc_prod_label_testcind';       // ← Suitelet script ID
  const SUITELET_DEPLOY_ID = 'customdeploy1';       // ← Suitelet deployment ID
  const CSR_FIELD           = 'tranid';              // ← field on TO that holds the CSR

  function beforeLoad(context) {
    if (context.type !== context.UserEventType.VIEW) return;

    var csrValue = context.newRecord.getValue({ fieldId: CSR_FIELD });
    if (!csrValue) {
      log.debug('tc_shipping_label_ue', 'No CSR on this TO — skipping button');
      return;
    }

    // Build the Suitelet URL with mode=transfer and CSR pre-filled
    var suiteletUrl = url.resolveScript({
      scriptId:     SUITELET_SCRIPT_ID,
      deploymentId: SUITELET_DEPLOY_ID,
      params: {
        mode:       'transfer',
        csr_number: csrValue
      }
    });

    // Store URL in a hidden field for the client script
    var urlField = context.form.addField({
      id:    'custpage_ship_label_url',
      type:  'text',
      label: 'Ship Label URL'
    });
    urlField.updateDisplayType({ displayType: 'hidden' });
    urlField.defaultValue = suiteletUrl;

    // Add the button
    context.form.addButton({
      id:           'custpage_btn_ship_label',
      label:        'Print Shipping Label',
      functionName: 'openShippingLabel'
    });

    // Attach the client script
    context.form.clientScriptModulePath = './tc_shipping_label_cs.js';
  }

  return { beforeLoad: beforeLoad };
});
