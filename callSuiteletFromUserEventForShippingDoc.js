/**
 * @NApiVersion 2.x
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 */
define(['N/ui/serverWidget', 'N/url', 'N/record', 'N/runtime', 'N/search'], function (ui, url, record, runtime, search) {

  function beforeLoad(context) {
    if (context.type === context.UserEventType.VIEW) {
      var form = context.form;

      // Add a custom button to the form
      var scriptUrl = url.resolveScript({
        scriptId: 'customscript3587',
        deploymentId: 'customdeploy1'
      });
      var recordId = context.newRecord.id;
      var newPDF = true; //(context.newRecord).getValue({fieldId: 'custbody_tc_print_new_pdf'})

      var customerid = (context.newRecord).getValue({ fieldId: 'custbody_tc_customer' })
      var doc = (context.newRecord).getText({ fieldId: 'tranid' })
      var date = (context.newRecord).getText({ fieldId: 'custbody_tc_actual_ship_date' })
      var shipdate = (context.newRecord).getText({ fieldId: 'custbody_tc_schedule_shipment_date' })
     var salesorderText = context.newRecord.getText({ fieldId: 'custbody_tc_related_tran' }) || '';
     var salesorder = salesorderText.split("#")[1] || '';
      var owner = (context.newRecord).getText({ fieldId: 'custbody_tc_load_owner' })

            if(customerid){
              var customerSearchObj = search.create({
         type: "customer",
         filters:
         [
            ["internalid","anyof",customerid]
         ],
         columns:
         [
           search.createColumn({
               name: "custentity_market_value_automation",
               label: "custentity_market_value_automation"
            }),
            search.createColumn({
               name: "email",
               join: "CUSTENTITY_TC_SALES_OPS",
               label: "Email"
            }),
            search.createColumn({
               name: "formulatext",
               formula: "case when {contact.role} = 'Shipping' then {contact.email} end",
               label: "Shipping Role"
            }),
            search.createColumn({
               name: "formulatext1",
               formula: "case when {contact.role} = 'Order Confirmation' then {contact.email} end",
               label: "Order Role"
            })
         ]
      });
      var searchResultCount = customerSearchObj.runPaged().count;
      var rep_mail = '';
      var customermail = '';
      var market = false;
      customerSearchObj.run().each(function(result){
         var opsEmail = result.getValue({name: "email",join: "CUSTENTITY_TC_SALES_OPS"})
         var shippingEmail = result.getValue({name: "formulatext"});
         var orderEmail = result.getValue({name: "formulatext1"});
         var marketCheck = result.getValue({name: "custentity_market_value_automation"});
         if (marketCheck) market = true;
         if (opsEmail) rep_mail = opsEmail;
         if (shippingEmail || orderEmail) customermail = shippingEmail || orderEmail;
         return true;
      });
            }
      // var customermail, market, sales_rep;
      // if (customerid) {
      //   var customerRec = record.load({ type: 'customer', id: customerid })
      //   customermail = customerRec.getValue({ fieldId: 'email' })
      //   market = customerRec.getValue({ fieldId: 'custentity_market_value_automation' })
      //   sales_rep = customerRec.getValue({ fieldId: 'salesrep' })
      // }

      // var rep_mail = '';
      // if (sales_rep) {
      //   var empRec = record.load({ type: 'employee', id: sales_rep })
      //   rep_mail = empRec.getValue({ fieldId: 'email' })
      // }

      var uniqueSales = [];
      var uniquePO = [];
      var lineCount = (context.newRecord).getLineCount({ sublistId: 'line' })
      for (var i = 0; i < lineCount; i++) {
var salesText = context.newRecord.getSublistText({
    sublistId: 'line',
    fieldId: 'custcol_tc_sales_order',
    line: i
}) || '';

var sales = salesText.split("#")[1] || '';       
        if (sales && uniqueSales.indexOf(sales) === -1) {
          uniqueSales.push(sales); // Add it to the array
          var po = (context.newRecord).getSublistValue({ sublistId: 'line', fieldId: 'custcol_tc_po_number', line: i })
          uniquePO.push(po);
        }

      }
      var salesString = uniqueSales.join(', ');
      var poString = uniquePO.join(', ');
      log.debug('customermail', customermail)


      function makeUrl(base, params) {
        return base + (base.indexOf('?') === -1 ? '?' : '&') + Object.keys(params).map(function (key) {
          return encodeURIComponent(key) + '=' + encodeURIComponent(String(params[key]));
        }).join('&');
      }

      var baseURL = runtime.envType === runtime.EnvType.PRODUCTION
        ? 'https://6518122.app.netsuite.com'
        : 'https://6518122-sb1.app.netsuite.com';
      var emailBase = baseURL + '/app/common/custom/custrecordentry.nl';
      var menus = {
        print: [
          { label: 'Packing Slip', url: makeUrl(scriptUrl, { recId: recordId }) },
          { label: 'BOL', url: makeUrl(scriptUrl, { recIdBOL: recordId, newPDF: newPDF, market: market }) },
          { label: 'Load Confirmation', url: makeUrl(scriptUrl, { recIdLoad: recordId }) },
          { label: 'Invoice', url: makeUrl(scriptUrl, { recIdPforma: recordId, newPDF: newPDF, market: market }) },
          { label: 'USMCA', url: makeUrl(scriptUrl, { recIdPUsmac: recordId }) }
        ],
        email: [
          { label: 'Email', url: makeUrl(emailBase, {
            rectype: 2529, csr: recordId, salesString: salesString, poString: poString,
            email: customermail, custid: customerid, shipdate: shipdate,
            salesorder: salesorder, date: date, owner: owner, repmail: rep_mail, doc: doc
          }) },
          { label: 'Email Load Confirmation', url: makeUrl(emailBase, {
            rectype: 2529, csrid: recordId, custid: customerid
          }) }
        ]
      };

      form.addButton({
        id: 'custpage_csr_print_docs', label: 'Print Docs',
        functionName: "window.tcCsrDocumentMenu('print')"
      });
      form.addButton({
        id: 'custpage_csr_email_docs', label: 'Email',
        functionName: "window.tcCsrDocumentMenu('email')"
      });
      var menuField = form.addField({
        id: 'custpage_csr_document_menu', type: ui.FieldType.INLINEHTML, label: 'Document Actions'
      });
      var safeMenus = JSON.stringify(menus).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
      menuField.defaultValue = '<script>(' + installDocumentMenu.toString() + ')(' + safeMenus + ');</script>';
    }
  }

  function installDocumentMenu(menus) {
    var closeCurrent = null;
    window.tcCsrDocumentMenu = function (kind) {
      if (!menus[kind]) return;
      if (closeCurrent) closeCurrent();
      var previousFocus = document.activeElement;
      var isPrint = kind === 'print';
      var overlay = document.createElement('div');
      overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:100000;display:flex;align-items:center;justify-content:center;font:14px Arial,sans-serif;';
      var panel = document.createElement('div');
      panel.style.cssText = 'background:white;color:#243746;border-radius:8px;padding:24px;width:420px;max-width:90vw;max-height:85vh;overflow:auto;box-shadow:0 8px 30px rgba(0,0,0,.25);';
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
      panel.setAttribute('aria-labelledby', 'tc-csr-doc-title');
      var heading = document.createElement('h2');
      heading.id = 'tc-csr-doc-title';
      heading.textContent = isPrint ? 'Print Documents' : 'Email Documents';
      heading.style.cssText = 'font-size:20px;margin:0 0 16px;';
      panel.appendChild(heading);
      var prompt = document.createElement('p');
      prompt.textContent = isPrint ? 'Select the document to print:' : 'Select the email action:';
      panel.appendChild(prompt);
      var radios = [];
      menus[kind].forEach(function (action, index) {
        var label = document.createElement('label');
        label.style.cssText = 'display:block;padding:12px;border:1px solid #d5dde5;border-radius:4px;margin:8px 0;cursor:pointer;';
        var radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'tc-csr-document-action';
        radio.value = String(index);
        radio.style.marginRight = '10px';
        label.appendChild(radio);
        label.appendChild(document.createTextNode(action.label));
        panel.appendChild(label);
        radios.push(radio);
      });
      var error = document.createElement('p');
      error.setAttribute('role', 'alert');
      error.style.color = '#b42318';
      panel.appendChild(error);
      var footer = document.createElement('div');
      footer.style.cssText = 'display:flex;justify-content:flex-end;gap:10px;margin-top:20px;';
      function button(text) {
        var element = document.createElement('button');
        element.type = 'button';
        element.textContent = text;
        element.style.cssText = 'padding:9px 18px;border:1px solid #aebccc;border-radius:4px;cursor:pointer;';
        footer.appendChild(element);
        return element;
      }
      var cancel = button('Cancel');
      var submit = button(isPrint ? 'Print' : 'Continue');
      submit.style.background = '#245b89';
      submit.style.color = 'white';
      submit.disabled = true;
      radios.forEach(function (radio) {
        radio.addEventListener('change', function () { submit.disabled = false; error.textContent = ''; });
      });
      function close() {
        document.removeEventListener('keydown', onKey, true);
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        closeCurrent = null;
        if (previousFocus && previousFocus.focus) previousFocus.focus();
      }
      function onKey(event) {
        if (event.key === 'Escape') { event.preventDefault(); close(); }
        if (event.key === 'Tab') {
          var focusable = radios.concat([cancel]).concat(submit.disabled ? [] : [submit]);
          var index = focusable.indexOf(document.activeElement);
          if (event.shiftKey && index <= 0) { event.preventDefault(); focusable[focusable.length - 1].focus(); }
          else if (!event.shiftKey && (index === -1 || index === focusable.length - 1)) { event.preventDefault(); focusable[0].focus(); }
        }
      }
      cancel.addEventListener('click', close);
      overlay.addEventListener('click', function (event) { if (event.target === overlay) close(); });
      submit.addEventListener('click', function () {
        var selected = radios.filter(function (radio) { return radio.checked; })[0];
        if (!selected) return;
        var target = menus[kind][Number(selected.value)].url;
        var opened = isPrint ? window.open(target, '_blank') : window.open(target, 'popUpWindow',
          'popup=yes,toolbar=no,menubar=no,scrollbars=no,resizable=no,top=0,left=0,width=1100,height=700');
        if (!opened) { error.textContent = 'Please allow popups for NetSuite, then try again.'; return; }
        close();
      });
      panel.appendChild(footer);
      overlay.appendChild(panel);
      document.body.appendChild(overlay);
      closeCurrent = close;
      document.addEventListener('keydown', onKey, true);
      radios[0].focus();
    };
  }

  return {
    beforeLoad: beforeLoad
  };
});
