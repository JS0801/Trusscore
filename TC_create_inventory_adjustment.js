/**
* @NApiVersion 2.x
* @NScriptType UserEventScript
*/

define(['N/record', 'N/log', 'N/search', 'N/runtime', 'N/format'], function (record, log, search, runtime, format) {

  function afterSubmit(context) {
    // Check if the script is running after a record has been created or updated
    if (context.type !== context.UserEventType.CREATE && context.type !== context.UserEventType.EDIT) {
      return;
    }

    try {
      // ===== Script Parameters (memo & date) =====
      var script = runtime.getCurrentScript();

      // Header/line memo
      var paramMemo = script.getParameter({ name: 'custscript_tc_memo' }) || 'Inventory Count';

      // Transaction date (expects a date string per account format). Defaults to today if empty/invalid.
      var paramDateStr = script.getParameter({ name: 'custscript_tc_date' });
      var paramTranDate;
      try {
        paramTranDate = paramDateStr
          ? format.parse({ value: paramDateStr, type: format.Type.DATE })
          : new Date();
      } catch (eParse) {
        log.error('Invalid custscript_tc_date; defaulting to today', { value: paramDateStr, err: eParse.message });
        paramTranDate = new Date();
      }

      // Load the record that triggered the after submit script
      var currentRecord = context.newRecord;
      var recType = currentRecord.type;
      var recID = currentRecord.id;
      var rel_adj = currentRecord.getValue({ fieldId: 'custrecord_tc_related_inv_adj' });
      var validation = currentRecord.getValue({ fieldId: 'custrecord_tc_final_count' });
      var lotnum = currentRecord.getValue({ fieldId: 'custrecordcustrecord_tc_countlot' });
      var ifLotFreshCreated = validateLot(lotnum);
      log.debug('ifLotFreshCreated', ifLotFreshCreated);
      var relatedSnap = 1234;

      var customrecordcustrecord_tc_invcountSearchObj = search.create({
        type: "customrecordcustrecord_tc_invcount",
        filters:
          [
            ["internalid", "anyof", recID],
            "AND",
            ["custrecord_ds__related_snap_shot_rec", "noneof", "@NONE@"],
            "AND",
            ["isinactive", "is", "F"]
          ],
        columns:
          [
            search.createColumn({ name: "custrecord_ds__related_snap_shot_rec", label: "Related Snap Shot Record" })
          ]
      });
      var searchResultCount = customrecordcustrecord_tc_invcountSearchObj.runPaged().count;
      log.debug("customrecordcustrecord_tc_invcountSearchObj result count", searchResultCount);
      customrecordcustrecord_tc_invcountSearchObj.run().each(function (result) {
        relatedSnap = result.getValue({ name: 'custrecord_ds__related_snap_shot_rec' });
        return true;
      });

      var itemId = currentRecord.getValue({ fieldId: 'custrecordcustrecord_tc_countitem' });
      var locationId = currentRecord.getValue({ fieldId: 'custrecordcustrecord_tc_countplant' });
      var quantity = currentRecord.getValue({ fieldId: 'custrecordcustrecord_tc_countqty' });
      var bin = currentRecord.getValue({ fieldId: 'custrecordcustrecord_tc_countbin' });
      var binText = currentRecord.getText({ fieldId: 'custrecordcustrecord_tc_countbin' });

      log.debug('Current Record Details', {
        Final_Checkbox: validation,
        relatedSnap: relatedSnap,
        locationId: locationId,
        itemId: itemId,
        quantity: quantity,
        bin: bin,
        lotnum: lotnum
      });
      log.debug('rel_adj', rel_adj);

      // Guardrails — no action if not validated, already adjusted, or no snapshot
      if (!validation || rel_adj || !relatedSnap) return;

      var locrec = record.load({ type: 'location', id: locationId });
      var subsidiary = locrec.getValue({ fieldId: 'subsidiary' });
      log.debug('subsidiary', subsidiary);

      var snapqty, snapbin, snapBinText;
      if (ifLotFreshCreated > 0 && relatedSnap != 1234) {
        var snaprec = record.load({ type: 'customrecord_tc_inv_count_snapshot', id: relatedSnap });
        snapqty = snaprec.getValue({ fieldId: 'custrecord_tc_snapshot_qty' });
        snapbin = snaprec.getValue({ fieldId: 'custrecord_tc_snapshot_bin' });
        snapBinText = snaprec.getText({ fieldId: 'custrecord_tc_snapshot_bin' });
      } else {
        snapqty = 0;
        snapbin = bin;
        snapBinText = binText;
      }

      if (snapBinText) {
        snapbin = GetBinID(snapBinText, locationId);
        log.debug('snapbin', snapbin);
      }

      log.debug('Current Snap Details', { snapqty: snapqty, snapbin: snapbin });
      log.debug('Qty', 'Main: ' + quantity + '  Snap: ' + snapqty);
      log.debug('Bin', 'Main: ' + bin + '  Snap: ' + snapbin);

      var iaarray = [];
      var adj_count = parseFloat(quantity) - parseFloat(snapqty);

      if (snapbin == bin) {
        if (adj_count == 0) {
          record.submitFields({
            id: recID,
            type: recType,
            values: { custrecord_tc_no_adj_required: true }
          });
          return;
        }
        iaarray.push({ binnumber: bin, adj_count: adj_count });
      } else if (snapbin != bin && adj_count == 0) {
        log.debug('BIN Transfer Needs to be created', 'BIN Transfer Needs to be created');
        record.submitFields({
          id: recID,
          type: recType,
          values: { custrecord_tc_no_adj_required: true }
        });
        return;
      } else {
        iaarray.push({ binnumber: snapbin, adj_count: -snapqty });
        iaarray.push({ binnumber: bin, adj_count: quantity });
      }

      log.debug('iaarray', iaarray);

      // Create an Inventory Adjustment record
      var inventoryAdjustment = record.create({
        type: record.Type.INVENTORY_ADJUSTMENT,
        isDynamic: true
      });

      inventoryAdjustment.setValue({ fieldId: 'subsidiary', value: subsidiary });

      inventoryAdjustment.setValue({ fieldId: 'custbody_atlas_mfg_prm_adjust_reason', value: 2 });

      // Use parameterized date & memo
      inventoryAdjustment.setValue({ fieldId: 'trandate', value: paramTranDate });
      inventoryAdjustment.setValue({ fieldId: 'memo', value: paramMemo });

      inventoryAdjustment.setValue({ fieldId: 'account', value: 754 }); // 5015060 Cost of Inventory Sold : Inventory Count Adjustments
      inventoryAdjustment.setValue({ fieldId: 'department', value: 9 }); // 300 - Production

      for (var i = 0; i < iaarray.length; i++) {
        inventoryAdjustment.selectNewLine({ sublistId: 'inventory' });

        inventoryAdjustment.setCurrentSublistValue({
          sublistId: 'inventory',
          fieldId: 'item',
          value: itemId
        });

        inventoryAdjustment.setCurrentSublistValue({
          sublistId: 'inventory',
          fieldId: 'memo',
          value: paramMemo
        });

        inventoryAdjustment.setCurrentSublistValue({
          sublistId: 'inventory',
          fieldId: 'location',
          value: locationId
        });

        inventoryAdjustment.setCurrentSublistValue({
          sublistId: 'inventory',
          fieldId: 'adjustqtyby',
          value: iaarray[i].adj_count
        });

        var inventoryDetailSubrecord = inventoryAdjustment.getCurrentSublistSubrecord({
          sublistId: 'inventory',
          fieldId: 'inventorydetail'
        });

        // Ensure at least one assignment line exists
        inventoryDetailSubrecord.selectLine({ sublistId: 'inventoryassignment', line: 0 });
        log.debug('lotnum', lotnum);

        inventoryDetailSubrecord.setCurrentSublistText({
          sublistId: 'inventoryassignment',
          fieldId: 'receiptinventorynumber',
          text: lotnum
        });

        inventoryDetailSubrecord.setCurrentSublistValue({
          sublistId: 'inventoryassignment',
          fieldId: 'binnumber',
          value: iaarray[i].binnumber
        });

        // inventoryDetailSubrecord.setCurrentSublistText({sublistId: 'inventoryassignment',fieldId: 'inventorystatus',text: 'Good'});

        inventoryDetailSubrecord.setCurrentSublistValue({
          sublistId: 'inventoryassignment',
          fieldId: 'quantity',
          value: iaarray[i].adj_count
        });

        inventoryDetailSubrecord.commitLine({ sublistId: 'inventoryassignment' });

        inventoryAdjustment.commitLine({ sublistId: 'inventory' });
      }

      // Save the Inventory Adjustment
      var adjustmentId = inventoryAdjustment.save();
      log.audit('Inventory Adjustment Created', 'ID: ' + adjustmentId);

      if (adjustmentId) {
        record.submitFields({
          type: recType,
          id: recID,
          values: {
            custrecord_tc_related_inv_adj: adjustmentId,
            custrecord_tc_error_notes: ''
          },
          options: { ignoreMandatoryFields: true }
        });
      }

    } catch (e) {
      // Note: recType/recID defined before try-catch usage
      try {
        record.submitFields({
          type: recType,
          id: recID,
          values: { custrecord_tc_error_notes: e.message },
          options: { ignoreMandatoryFields: true }
        });
      } catch (_) { /* ignore secondary failure */ }

      log.error('Error Creating Inventory Adjustment', e.toString());
    }
  }

  function GetBinID(binText, locationID) {
    var binID = '';
    var binSearchObj = search.create({
      type: "bin",
      filters:
        [
          ["location", "anyof", locationID],
          "AND",
          ["binnumber", "is", binText]
        ],
      columns:
        [
          search.createColumn({ name: "internalid", label: "Internal ID" })
        ]
    });
    var searchResultCount = binSearchObj.runPaged().count;
    log.debug("binSearchObj result count", searchResultCount);
    binSearchObj.run().each(function (result) {
      binID = result.getValue({ name: "internalid" });
      return true;
    });

    return binID;
    }

  function validateLot(lotNumber) {
    var inventorynumberSearchObj = search.create({
      type: "inventorynumber",
      filters:
        [
          ["inventorynumber", "is", lotNumber]
        ],
      columns:
        [
          search.createColumn({ name: "internalid", label: "Internal ID" })
        ]
    });
    var searchResultCount = inventorynumberSearchObj.runPaged().count;
    return searchResultCount;
  }

  return {
    afterSubmit: afterSubmit
  };
});
