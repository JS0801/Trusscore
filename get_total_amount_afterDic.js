/**
* @NApiVersion 2.x
* @NScriptType ClientScript
*/
define(['N/currentRecord','N/search','N/log'],function(currentRecord,search,log) {

  function fieldChanged(context) {

    var partNumber;

    var record = context.currentRecord;
    var fieldName = context.fieldId;
    var sublistName = context.sublistId;
    var sublistFieldName = context.fieldId;
    try {
      //if(sublistFieldName == 'quantity' && sublistName == 'item'){
      if (sublistName == 'item' &&
    (sublistFieldName == 'quantity' ||
    (record.type == 'returnauthorization' &&
    (sublistFieldName == 'rate' || sublistFieldName == 'custcol_tc_discount')))) {
  
  
  
          var item = record.getCurrentSublistValue({sublistId:'item',fieldId:'item',ignoreFieldChange:true});
          log.debug({title:'item',details:item})
  
          var quantity = record.getCurrentSublistValue({sublistId:'item',fieldId:'quantity',ignoreFieldChange:true});
          log.debug({title:'quantity',details:quantity})
  
          var rate = record.getCurrentSublistValue({sublistId:'item',fieldId:'rate',ignoreFieldChange:true});
          log.debug({title:'rate',details:rate})
  
          var discount = record.getCurrentSublistValue({sublistId:'item',fieldId:'custcol_tc_discount',ignoreFieldChange:true});
          log.debug({title:'discount',details:discount})
  
  
  
          if(!isEmpty(discount)){
  
            var amount = (parseFloat(quantity)*parseFloat(rate))*(parseFloat(discount)/100)
            log.debug({title:'amount',details:parseFloat(quantity)*parseFloat(rate)})
            log.debug({title:'discount',details:(parseFloat(discount)/100)})
  
  
            amount = (parseFloat(quantity)*parseFloat(rate)) - parseFloat(amount)
  
            record.setCurrentSublistValue({sublistId:'item',fieldId:'amount',value:amount,ignoreFieldChange:true})
  
          }
  
      }
    } catch (e) {
      log.debug({title:'ERROR',details:e})

    } 




  }

  return {
    fieldChanged: fieldChanged
  };
});

function isEmpty(value) {
  if (value === null) {
    return true;
  } else if (value === undefined) {
    return true;
  } else if (value === '') {
    return true;
  } else if (value === ' ') {
    return true;
  } else if (value === 'null') {
    return true;
  } else {
    return false;
  }
}
