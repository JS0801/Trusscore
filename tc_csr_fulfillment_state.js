/** @NApiVersion 2.1 
 * @NModuleScope SameAccount 
 * */
define(['N/record', 'N/search', 'N/url'], (record, search, url) => {
    const checked = v => v === true || v === 'T';
    const same = (a, b) => Math.abs(Number(a) - Number(b)) < 0.00000001;
    function each(s, fn) {
        const pages = s.runPaged({ pageSize: 1000 });
        pages.pageRanges.forEach(p => pages.fetch({ index: p.index }).data.forEach(fn));
    }
    function getState(csrId) {
        if (!/^\d+$/.test(String(csrId))) throw new Error('A valid CSR ID is required.');
        const csr = record.load({ type: 'customtransaction118', id: csrId, isDynamic: false });
        if (checked(csr.getValue('custbody_ds_scrap_record'))) return { ready: false, orders: [], reason: 'CSR is cancelled.' };
        const tasks = {}, picked = {}, orders = {}, tracking = {};
        each(search.create({ type: 'customrecord_tc_csr_pick',
            filters: [['custrecord_tc_csr_pt_csr', 'anyof', csrId]],
            columns: [search.createColumn({ name: 'internalid', sort: search.Sort.ASC }), 'custrecord_tc_csr_pt_status']
        }), r => { tasks[String(r.id)] = String(r.getValue('custrecord_tc_csr_pt_status')); });
        const ids = Object.keys(tasks);
        for (let offset = 0; offset < ids.length; offset += 900) {
            each(search.create({ type: 'customrecord_csr_pick_task_inventory_det',
                filters: [['custrecord_csr_pick_task', 'anyof', ids.slice(offset, offset + 900)], 'AND', ['isinactive', 'is', 'F']],
                columns: [search.createColumn({ name: 'internalid', sort: search.Sort.ASC }), 'custrecord_csr_pick_task', 'custrecord__lot_quantity']
            }), r => { const id = String(r.getValue('custrecord_csr_pick_task')); picked[id] = (picked[id] || 0) + (Number(r.getValue('custrecord__lot_quantity')) || 0); });
        }
        let invalid = false;
        for (let i = 0; i < csr.getLineCount({ sublistId: 'line' }); i++) {
            const value = fieldId => csr.getSublistValue({ sublistId: 'line', fieldId, line: i });
            const task = String(value('custcol_csr_pick_task_link') || '');
            if (checked(value('custcol_ds_remove')) || tasks[task] === '4') continue;
            const item = String(value('custcol_tc_item') || '');
            const quantity = Number(value('custcol_tc_shipping_qty')) || 0;
            if (!item || quantity <= 0) continue;
            const soId = String(value('custcol_tc_sales_order') || '');
            const lineId = String(value('custcol_tc_line_id') || '');
            if (!soId || !lineId) { invalid = true; continue; }
            if (!orders[soId]) orders[soId] = { id: soId, lines: [], fulfillments: [], ready: true, completed: false, error: '' };
            orders[soId].lines.push({ id: task, itemId: item, quantity, pickedQty: picked[task] || 0,
                salesOrderId: soId, lineId, shipLocId: csr.getValue('custbody_tc_shipping_loc') });
            if (!['2', '3', '5'].includes(tasks[task]) || !same(quantity, picked[task] || 0)) {
                orders[soId].ready = false; orders[soId].error = 'All CSR quantities must be picked and released.';
            }
        }
        const fulfilledQty = {};
        each(search.create({ type: 'itemfulfillment', filters: [
            ['custcol_tc_related_shipping_record', 'anyof', csrId], 'AND', ['mainline', 'is', 'F'], 'AND', ['taxline', 'is', 'F'], 'AND', ['shipping', 'is', 'F']
        ], columns: [search.createColumn({ name: 'internalid', sort: search.Sort.ASC }), 'tranid', 'createdfrom', 'orderline', 'quantity'] }), r => {
            const soId = String(r.getValue('createdfrom')), order = orders[soId];
            if (!order) return;
            const key = soId + '_' + r.getValue('orderline');
            fulfilledQty[key] = (fulfilledQty[key] || 0) + Math.abs(Number(r.getValue('quantity')) || 0);
            if (!order.fulfillments.some(f => f.id === String(r.id))) order.fulfillments.push({ id: String(r.id), name: r.getValue('tranid'), url: url.resolveRecord({ recordType: record.Type.ITEM_FULFILLMENT, recordId: r.id }) });
        });
        Object.values(orders).forEach(order => {
            const so = record.load({ type: record.Type.SALES_ORDER, id: order.id, isDynamic: false });
            order.name = so.getValue('tranid');
            if (order.fulfillments.length) {
                order.completed = order.lines.every(l => (fulfilledQty[order.id + '_' + l.lineId] || 0) + 0.00000001 >= l.quantity);
                order.ready = false;
                order.error = order.completed ? '' : 'An existing partial fulfillment needs review. No additional fulfillment was created.';
                return;
            }
            const seen = {};
            order.lines.forEach(line => {
                if (seen[line.lineId]) { order.ready = false; order.error = 'Duplicate sales order line references on this CSR need review.'; }
                seen[line.lineId] = true;
                const index = so.findSublistLineWithValue({ sublistId: 'item', fieldId: 'line', value: Number(line.lineId) });
                if (index < 0 || String(so.getSublistValue({ sublistId: 'item', fieldId: 'item', line: index })) !== line.itemId) {
                    order.ready = false; order.error = 'CSR item or line reference does not match the sales order.'; return;
                }
                if (String(so.getSublistValue({ sublistId: 'item', fieldId: 'custcol_tc_related_shipping_record', line: index })) !== String(csrId)) {
                    order.ready = false; order.error = 'Sales order line is not linked to this CSR.';
                }
                if (!tracking[line.itemId]) tracking[line.itemId] = search.lookupFields({ type: 'item', id: line.itemId, columns: ['islotitem', 'isserialitem'] });
                if (checked(tracking[line.itemId].isserialitem)) { order.ready = false; order.error = 'Serial-number picking is not supported.'; }
                line.stagingQty = 0;
                if (checked(tracking[line.itemId].islotitem)) {
                    if (so.hasSublistSubrecord({ sublistId: 'item', fieldId: 'inventorydetail', line: index })) {
                        const detail = so.getSublistSubrecord({ sublistId: 'item', fieldId: 'inventorydetail', line: index });
                        for (let j = 0; j < detail.getLineCount({ sublistId: 'inventoryassignment' }); j++) line.stagingQty += Number(detail.getSublistValue({ sublistId: 'inventoryassignment', fieldId: 'quantity', line: j })) || 0;
                    }
                    if (!same(line.quantity, line.stagingQty)) { order.ready = false; order.error = 'Push picked quantities to the sales order first.'; }
                }
            });
        });
        const list = Object.values(orders);
        return { csrId: String(csrId), csrNumber: csr.getValue('tranid'), orders: list,
            ready: !invalid && list.some(o => !o.completed) && list.every(o => o.completed || o.ready),
            reason: invalid ? 'CSR has missing sales order line references.' : '' };
    }
    return { getState };
});
