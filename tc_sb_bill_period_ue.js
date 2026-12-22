/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 */
define(['N/search','N/ui/message','N/error','N/format','N/runtime'], (search,message,error,format,runtime) => {
    const value = (rec,id) => rec.getValue({fieldId:id});
    const yes = v => v === true || v === 'T';
    function applies(rec) {
        return runtime.accountId === '6518122_SB1' && rec && rec.id && rec.type === 'vendorbill' &&
            String(value(rec,'approvalstatus')) === '1' &&
            !value(rec,'custbody_tc_related_tran') && !value(rec,'createdfrom') && !yes(value(rec,'memorized'));
    }
    function check(rec) {
        // Pending bills may have a display period sourced on load but no persisted period.
        const row = search.create({type:'vendorbill',filters:[['internalid','anyof',rec.id],'AND',['mainline','is','T']],
            columns:[search.createColumn({name:'formulanumeric',formula:'{postingperiod.id}'})]}).run().getRange({start:0,end:1})[0];
        if (!row) throw Error('Bill unavailable');
        const id = row.getValue(row.columns[0]);
        const date = format.format({value:value(rec,'trandate'),type:format.Type.DATE});
        const filters = id ? [['internalid','anyof',id]] :
            [['isquarter','is','F'],'AND',['isyear','is','F'],'AND',['isadjust','is','F'],'AND',
             ['startdate','onorbefore',date],'AND',['enddate','onorafter',date]];
        const periods = search.create({type:'accountingperiod',filters,
            columns:['periodname','closed','aplocked','alllocked']}).run().getRange({start:0,end:2});
        if (periods.length !== 1) throw Error('Cannot uniquely identify period for '+date);
        const p=periods[0], flags=['closed','aplocked','alllocked'].map(k=>p.getValue({name:k}));
        if (flags.some(v=>![true,false,'T','F'].includes(v))) throw Error('Period flags unavailable');
        if (!flags.some(yes)) return '';
        return (id ? 'The saved posting period' : 'The bill date period')+' ('+p.getValue({name:'periodname'})+') is '+
            (yes(flags[0])?'closed.':'locked for payables.');
    }
    function reason(rec) {
        try { return check(rec); }
        catch(e) { log.error({title:'Bill period check '+rec.id,details:e});return 'The accounting period could not be verified.'; }
    }
    const guidance = ' Approval and rejection are disabled. Contact Accounting to review the period before proceeding.';
    function beforeLoad(ctx) {
        if (!['view','edit'].includes(ctx.type) || !ctx.form || !applies(ctx.newRecord)) return;
        const why=reason(ctx.newRecord);
        if (!why) return;
        ctx.form.addPageInitMessage({type:message.Type.WARNING,title:'Vendor bill approval on hold',message:why+guidance});
        for (const n of [632,633,965,966,1506,1507]) {
            const id='custpageworkflow'+n;
            if(ctx.form.getButton({id})) ctx.form.removeButton({id});
        }
    }
    function beforeSubmit(ctx) {
        if (!applies(ctx.oldRecord)) return;
        const next=String(value(ctx.newRecord,'approvalstatus')||'');
        if (!['2','3'].includes(next) && !['approve','reject'].includes(ctx.type)) return;
        const why=reason(ctx.oldRecord);
        if(why) throw error.create({name:'TC_BILL_PERIOD_RESTRICTED',message:why+guidance,notifyOff:true});
    }
    return {beforeLoad,beforeSubmit};
});
