/**
* @NApiVersion 2.x
* @NScriptType UserEventScript
* @NModuleScope SameAccount
*/
define(['N/search', 'N/log', 'N/record'], function(search, log, record) {

  function afterSubmit(context) {
    if (context.type === context.UserEventType.CREATE || context.type === context.UserEventType.EDIT) {
      try {

        var newRecord = context.newRecord;
        var current_rec = newRecord.id;
        var countLot = newRecord.getValue({ fieldId: 'custrecordcustrecord_tc_countlot' });
        var countlocation = newRecord.getValue({ fieldId: 'custrecordcustrecord_tc_countplant' });
        var countedItem = newRecord.getValue({ fieldId: 'custrecordcustrecord_tc_countitem' });

        if (countLot && countlocation) {
        var customrecord_tc_inv_count_snapshotSearchObj = search.create({
           type: "customrecord_tc_inv_count_snapshot",
           filters:
           [
              ["custrecord_tc_snapshot_lot.inventorynumber","is",countLot], 
      "AND", 
      ["custrecord_tc_snapshot_loc","anyof",countlocation], 
      "AND", 
      ["custrecord_tc_snapshot_item","anyof",countedItem], 
      "AND", 
      ["isinactive","is","F"]
           ],
           columns:
           [
              search.createColumn({
                  name: "internalid",
                  summary: "MAX",
                  label: "Internal ID"
              }),
              search.createColumn({
                  name: "islotitem",
                  join: "CUSTRECORD_TC_SNAPSHOT_ITEM",
                  summary: "GROUP",
                  label: "Is Lot Numbered Item"
              })
           ]
        });
        var searchResultCount = customrecord_tc_inv_count_snapshotSearchObj.runPaged().count;
        log.debug("customrecord_tc_inv_count_snapshotSearchObj result count",searchResultCount);
        customrecord_tc_inv_count_snapshotSearchObj.run().each(function(result){

          var rec_id = result.getValue({name: "internalid", summary: "MAX", label: "Internal ID"});
          
          var is_lot = result.getValue({
            name: "islotitem",
            join: "CUSTRECORD_TC_SNAPSHOT_ITEM",
            summary: "GROUP",
            label: "Is Lot Numbered Item"
          });

          if (is_lot == true) {
            record.submitFields({type:'customrecord_tc_inv_count_snapshot',id:rec_id,values:{custrecord_ds_related_count_detail_rec: current_rec}})
            record.submitFields({type:'customrecordcustrecord_tc_invcount',id:current_rec,values:{custrecord_ds__related_snap_shot_rec: rec_id}})
          }
          
         return true;
        });
     if(searchResultCount == 0){
       record.submitFields({type:'customrecordcustrecord_tc_invcount',id:current_rec,values:{custrecord_ds__related_snap_shot_rec: ''}})
     }
          
        }


      } catch (e) {
        log.error('error',e)

      }
    }
  }

  return {
    afterSubmit: afterSubmit
  };

});
