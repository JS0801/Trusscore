/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 */
define(['N/ui/serverWidget', 'N/url', 'N/record', 'N/runtime', 'N/search', './tc_csr_fulfillment_state'], function (ui, url, record, runtime, search, fulfillmentState) {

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
      try {
        var fulfillmentReady = fulfillmentState.getState(recordId);
        if (fulfillmentReady.ready) {
          form.addButton({ id: 'custpage_csr_create_fulfillments', label: 'Create Fulfillment', functionName: 'window.tcCsrCreateFulfillments()' });
          var fulfillmentConfig = JSON.stringify({ csrId: String(recordId), url: url.resolveScript({
            scriptId: 'customscript_tc_csr_automation', deploymentId: 'customdeploy_tc_csr_automation'
          }) }).replace(/</g, '\\u003c');
          form.addField({ id: 'custpage_csr_fulfillment_popup', type: ui.FieldType.INLINEHTML, label: 'Fulfillment Progress' }).defaultValue =
            '<script>(' + installFulfillmentPopup.toString() + ')(' + fulfillmentConfig + ');</script>';
        }
      } catch (e) {
        log.error('CSR fulfillment readiness', e);
      }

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

  function installFulfillmentPopup(config) {
    var active = false;
    window.tcCsrCreateFulfillments = function () {
      if (active) return;
      active = true;
      var running = false, rows = [], previousFocus = document.activeElement;
      var overlay = document.createElement('div');
      overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:100001;display:flex;align-items:center;justify-content:center;font:14px Arial;';
      var panel = document.createElement('div');
      panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-label', 'Create Fulfillments');
      panel.style.cssText = 'background:white;color:#243746;padding:24px;border-radius:8px;width:850px;max-width:92vw;max-height:85vh;overflow:auto;';
      var title = document.createElement('h2'); title.textContent = 'Create Fulfillments'; panel.appendChild(title);
      var summary = document.createElement('p'); summary.setAttribute('aria-live', 'polite'); summary.textContent = 'Checking sales orders…'; panel.appendChild(summary);
      var table = document.createElement('table'); table.style.cssText = 'width:100%;border-collapse:collapse;text-align:left;';
      var header = table.createTHead().insertRow();
      ['Sales Order', 'Status', 'Item Fulfillment / Details'].forEach(function (text) { var th = document.createElement('th'); th.textContent = text; th.style.padding = '10px'; header.appendChild(th); });
      var body = table.createTBody(); panel.appendChild(table);
      var footer = document.createElement('div'); footer.style.cssText = 'display:flex;justify-content:flex-end;gap:10px;margin-top:20px;';
      var retry = document.createElement('button'); retry.type = 'button'; retry.textContent = 'Retry Failed'; retry.hidden = true;
      var close = document.createElement('button'); close.type = 'button'; close.textContent = 'Close';
      [retry, close].forEach(function (b) { b.style.cssText = 'padding:10px 16px;cursor:pointer;'; footer.appendChild(b); });
      panel.appendChild(footer); overlay.appendChild(panel); document.body.appendChild(overlay);
      function beforeUnload(e) { if (running) { e.preventDefault(); e.returnValue = ''; } }
      window.addEventListener('beforeunload', beforeUnload);
      function closePopup() {
        if (running) return;
        document.removeEventListener('keydown', onKey, true);
        window.removeEventListener('beforeunload', beforeUnload); overlay.remove(); active = false;
        if (previousFocus) previousFocus.focus();
        window.location.reload();
      }
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); closePopup(); }
        if (e.key === 'Tab') {
          var controls = Array.prototype.slice.call(panel.querySelectorAll('a[href],button:not([disabled])')).filter(function (x) { return !x.hidden; });
          if (!controls.length) { e.preventDefault(); return; }
          var i = controls.indexOf(document.activeElement);
          if (e.shiftKey && i <= 0) { e.preventDefault(); controls[controls.length - 1].focus(); }
          else if (!e.shiftKey && (i === -1 || i === controls.length - 1)) { e.preventDefault(); controls[0].focus(); }
        }
      }
      document.addEventListener('keydown', onKey, true); close.onclick = closePopup; close.focus();
      function api(action, payload) {
        return fetch(config.url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: action, payload: payload }) })
          .then(function (response) { if (!response.ok) throw new Error('Request failed (' + response.status + ').'); return response.text(); })
          .then(function (text) { var data; try { data = JSON.parse(text); } catch (e) { throw new Error('Session expired or unexpected server response. Refresh and check existing fulfillments before retrying.'); } if (!data.success) throw new Error(data.error || 'Request failed.'); return data.data; });
      }
      function show(row, status, details) {
        row.status = status; row.statusCell.textContent = status; row.detailCell.textContent = '';
        if (typeof details === 'string') row.detailCell.textContent = details;
        else (details || []).forEach(function (f) { var a = document.createElement('a'); a.textContent = f.name || 'IF #' + f.id; a.href = f.url; a.target = '_blank'; a.rel = 'noopener'; a.style.marginRight = '10px'; row.detailCell.appendChild(a); });
      }
      function progress() { summary.textContent = rows.filter(function (r) { return r.status === 'Completed'; }).length + ' of ' + rows.length + ' sales orders completed.' + (running ? ' Keep this popup open.' : ''); }
      async function run() {
        running = true; close.disabled = true; retry.hidden = true;
        var queue = rows.filter(function (r) { return r.status === 'Waiting' || r.status === 'Failed'; });
        queue.forEach(function (r) { show(r, 'Waiting', ''); }); progress();
        async function worker() {
          while (queue.length) {
            var row = queue.shift(); show(row, 'Creating…', '');
            try { var result = await api('createCsrSalesOrderFulfillment', { csrId: config.csrId, salesOrderId: row.id }); show(row, 'Completed', result.fulfillments); }
            catch (e) { show(row, 'Failed', e.message); }
            progress();
          }
        }
        await Promise.all([worker(), worker()]);
        running = false; close.disabled = false; retry.hidden = !rows.some(function (r) { return r.status === 'Failed'; }); progress();
      }
      retry.onclick = run;
      api('getCsrFulfillmentState', { csrId: config.csrId }).then(function (state) {
        title.textContent = 'Create Fulfillments — ' + state.csrNumber;
        rows = state.orders.map(function (order) {
          var tr = body.insertRow(), name = tr.insertCell(), statusCell = tr.insertCell(), detailCell = tr.insertCell();
          [name, statusCell, detailCell].forEach(function (td) { td.style.cssText = 'padding:10px;border-bottom:1px solid #d5dde5;'; });
          name.textContent = order.name;
          var row = { id: order.id, statusCell: statusCell, detailCell: detailCell };
          show(row, order.completed ? 'Completed' : order.ready ? 'Waiting' : 'Not Ready', order.completed ? order.fulfillments : order.error);
          return row;
        });
        if (state.ready) return run();
        summary.textContent = state.reason || (rows.every(function (r) { return r.status === 'Completed'; }) ? 'All fulfillments are already complete.' : 'CSR is not ready. Review the details, then refresh the CSR.');
      }).catch(function (e) { summary.textContent = e.message; });
    };
  }

  return {
    beforeLoad: beforeLoad
  };
});
