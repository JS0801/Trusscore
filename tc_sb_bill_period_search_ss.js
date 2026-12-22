/**
 * @NApiVersion 2.1
 * @NScriptType ScheduledScript
 */
define(['N/search','N/runtime'],(search,runtime)=>{
    const title='TC | Pending Standalone Bills - Restricted Posting Period';
    const gate='TC | WF117 - Eligible Bill or Purchase Order';
    const gateId='customsearch_tc_sb_wf117_open';
    const flag=v=>v===true || v==='T';
    const main=()=>search.createFilter({name:'mainline',operator:'is',values:'T'});
    const numeric=formula=>search.createFilter({name:'formulanumeric',operator:'equalto',values:1,formula});
    function execute(){
        if(runtime.accountId!=='6518122_SB1') throw Error('SB1 only');
        const list=search.load({id:14037});
        if(list.title!==title) throw Error('Unexpected report');
        const open=[];
        const periods=search.create({type:'accountingperiod',filters:[['isquarter','is','F'],'AND',['isyear','is','F'],'AND',['isadjust','is','F'],'AND',['isinactive','is','F']],
            columns:['periodname','closed','aplocked','alllocked']}).run().getRange({start:0,end:1000});
        if(!periods.length || periods.length===1000) throw Error('Check period range');
        for(const p of periods){
            const flags=['closed','aplocked','alllocked'].map(name=>p.getValue({name}));
            if(flags.some(v=>![true,false,'T','F'].includes(v))) throw Error('Missing status');
            if(!flags.some(flag)) open.push("'"+p.getValue({name:'periodname'}).replace(/'/g,"''")+"'");
        }
        open.sort();
        const ok=open.length ? '{postingperiod} IN ('+open.join(',')+')' : '1=0';
        const rule="CASE WHEN {type}='Purchase Order' THEN 1 WHEN {type}='Bill' AND "+ok+" THEN 1 ELSE 0 END";
        const report="CASE WHEN {approvalstatus}='Pending Approval' AND NVL({memorized},'F')<>'T' AND {createdfrom} IS NULL AND NVL(LENGTH(TRIM({custbody_tc_related_tran})),0)=0 AND "+ok+" THEN 0 WHEN {approvalstatus}='Pending Approval' AND NVL({memorized},'F')<>'T' AND {createdfrom} IS NULL AND NVL(LENGTH(TRIM({custbody_tc_related_tran})),0)=0 THEN 1 ELSE 0 END";
        if(report.length>990) throw Error('Review formula length');
        let eligible;
        try {eligible=search.load({id:gateId});}
        catch(e) {
            if(!['INVALID_SEARCH','SSS_INVALID_SRCH_ID','INVALID_SEARCH_ID'].includes(e.name)) throw e;
            eligible=search.create({type:'transaction',title:gate,id:gateId,isPublic:false,columns:['internalid']});
        }
        if(eligible.title!==gate) throw Error('Unexpected workflow search');
        if(!eligible.filters.some(f=>f.formula===rule)){
            eligible.filters=[main(),numeric(rule)];
            log.audit({title:'Workflow condition search',details:eligible.save()});
        }
        if(!list.filters.some(f=>f.formula===report)){
            list.filters=[main(),search.createFilter({name:'type',operator:'anyof',values:['VendBill']}),numeric(report)];
            list.columns=['tranid','trandate','postingperiod','entity','subsidiary','nextapprover','amount'].map(name=>search.createColumn({name}));
            const count=list.runPaged().count;
            log.audit({title:'Report updated',details:[list.save(),count]});
        }
        log.audit({title:'Eligible periods',details:open});
    }
    return {execute};
});
