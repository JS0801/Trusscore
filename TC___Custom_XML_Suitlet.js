/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 * @NModuleScope SameAccount
 *
 * Trusscore - CSR (customtransaction118) -> Willson International EDI XML
 * Output follows Willson's latest samples (Oct 13 2026) tag-for-tag.
 *
 * WILLSON v2 (Oct 2026, Brent Wilson): mapping changes from the Willson XML Mapping Check
 * workbook. Every change is marked "WILLSON v2". Items still waiting on Eric are marked "TODO ERIC".
 *
 * WILLSON v3 (Nov 2 2026): Eric's review of samples SHIP-TCU-01194 / 01195. Changes marked "WILLSON v3":
 *   unit codes PK / CT, reporting units from Willson's updated tariff list (incl. M = metres),
 *   checks that stop the file (buyer tax ID, HTS codes, PGA flags), optional Master Bill counter.
 * Call: ...&recid=<CSR internal id>&rectype=customtransaction118
 */
define(['N/record', 'N/search', 'N/file', 'N/format', 'N/log', 'N/query'], (record, search, file, format, log, query) => {

    // WILLSON v2: Willson account number + MID per Trusscore plant (from Eric, Oct 13).
    // Keyed by province origin code. Shipping plant decides CUST_NO / MANUFACTURER_ID;
    // the plant that MADE each line (lot prefix) decides COUNTRY_ORIGIN / MANUFACTURER_ID2.
    const PLANTS = {
        XO: { custNo: '414173', mid: 'XOTRUINC140PAL', lotPrefix: 'TCC', name: 'Palmerston' },
        XA: { custNo: '414174', mid: 'XATRUALB5201CAL', lotPrefix: 'TCA', name: 'Calgary' }
    };

    const CONFIG = {
        MASTER_BILL_PREFIX: 'TC',      // WILLSON v2: TC + 8 digits, never reused
        CHARGES: '200',                // WILLSON v2: guide recommends hard-coding 200
        BUYER_SOURCE: 'CUSTOMER',      // WILLSON v2: 'CUSTOMER' (USMCA form lists the customer as importer) or 'SUBSIDIARY'. TODO ERIC: confirm.
        NO_LOT_ORIGIN: 'SHIP_FROM',    // WILLSON v2: lines with no TCA/TCC lot use the shipping plant's province. TODO LORI: confirm rule.
        // WILLSON v3: CBP reporting units from Willson's updated tariff list (Eric, Nov 2 2026): column C -> UOM_1, D -> UOM_2, E -> UOM_3.
        // Covers every 10-digit HTS code on active Trusscore items in Production. Codes not listed here stop the file (see checks).
        TARIFF_UOM: {
            '3904220000': ["KG"],
            '3916100000': ["KG"],
            '3916200020': ["M", "KG"],
            '3916200091': ["KG"],
            '3925900000': ["NO", "KG"],
            '3926908500': ["KG"],
            '3926909989': ["NO", "KG"],
            '4911100020': ["NO"],
            '4911100080': ["KG"],
            '7318141030': ["KG"],
            '7326908688': ["KG"],
            '7616995190': ["KG"]
        },
        // WILLSON v3: HTS codes that carry a PGA flag in Willson's list. Files stop until the PGA data is added.
        PGA_HTS: { '3926909989': 'FD1' },
        // WILLSON v3: Willson unit codes (Eric: PK = package, CT = carton). TODO ERIC: confirm the rest.
        WILLSON_UOM: { PKG: 'PK', CRT: 'CT', CTN: 'CT' },
        STRICT: true,                  // WILLSON v3: true = refuse to build a file Willson would reject, and list why
        // WILLSON v3: Master Bill counter (Eric: start TC00000001, +1 per XML). Fill in all four once the
        // counter record and CSR field exist; while any is blank the number is still built from the CSR id.
        MASTER_BILL_FIELD: '',         // CSR body field that stores the assigned Master Bill, e.g. 'custbody_tc_willson_master_bill'
        COUNTER_RECORD_TYPE: '',       // custom record holding the last number, e.g. 'customrecord_tc_willson_mb_counter'
        COUNTER_RECORD_ID: '',         // internal id of the single counter row
        COUNTER_FIELD: '',             // number field on that row, e.g. 'custrecord_tc_willson_mb_last'
        BROKER_FILER: 'F57',
        ENTRY_FILER_CODE: 'F57',
        DIVISION_NO: '7',
        CREATED_BY: 'EUP',
        ITEM_MID_FIELD: '',          // optional custom item field that already holds a 15-char MID
        GROUP_LINES_BY_BOL_GROUP: false, // true = one XML line per BOL Group (like the printed invoice)
        SAVE_TO_FOLDER_ID: null
    };

    const PROVINCE_MID = {
        AB: 'XA', ALBERTA: 'XA', BC: 'XC', 'BRITISH COLUMBIA': 'XC', MB: 'XM', MANITOBA: 'XM',
        NB: 'XB', 'NEW BRUNSWICK': 'XB', NL: 'XW', NEWFOUNDLAND: 'XW', 'NEWFOUNDLAND AND LABRADOR': 'XW',
        NS: 'XN', 'NOVA SCOTIA': 'XN', NT: 'XT', 'NORTHWEST TERRITORIES': 'XT', NU: 'XV', NUNAVUT: 'XV',
        ON: 'XO', ONTARIO: 'XO', PE: 'XP', 'PRINCE EDWARD ISLAND': 'XP', QC: 'XQ', QUEBEC: 'XQ',
        SK: 'XS', SASKATCHEWAN: 'XS', YT: 'XY', YUKON: 'XY'
    };
    const COUNTRY_ISO = {
        CANADA: 'CA', 'UNITED STATES': 'US', 'UNITED STATES OF AMERICA': 'US', USA: 'US',
        MEXICO: 'MX', CHINA: 'CN'
    };
    const MID_SKIP = ['A', 'AN', 'AND', 'OF', 'THE'];

    /* ----------------------------- helpers ----------------------------- */
    const isBlank = (x) => x === null || x === undefined || String(x).trim() === '' || String(x).trim() === '- None -';
    const chk = (x) => x === true || x === 'T';
    const num = (x) => {
        if (isBlank(x)) return 0;
        const n = parseFloat(String(x).replace(/[^0-9.\-]/g, ''));
        return isNaN(n) ? 0 : n;
    };
    const money = (n) => Number(n).toFixed(2);
    const dec = (n, dp) => Number(Number(n).toFixed(dp)).toString();
    const ascii = (x) => String(x)
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
        .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, '');
    const esc = (x) => ascii(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
    const up = (x) => (isBlank(x) ? '' : ascii(x).trim().toUpperCase());
    const iso = (s) => {
        const k = up(s);
        if (!k) return '';
        return COUNTRY_ISO[k] || (/^[A-Z]{2}$/.test(k) ? k : '');
    };
    const brLines = (x) => String(x || '').replace(/<br\s*\/?>/gi, '\n').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);

    const getV = (rec, id) => { try { const v = rec.getValue({ fieldId: id }); return isBlank(v) ? '' : v; } catch (e) { return ''; } };
    const getT = (rec, id) => { try { const v = rec.getText({ fieldId: id }); return isBlank(v) ? '' : v; } catch (e) { return ''; } };
    const lineV = (rec, sl, id, i) => { try { const v = rec.getSublistValue({ sublistId: sl, fieldId: id, line: i }); return isBlank(v) ? '' : v; } catch (e) { return ''; } };
    const lineT = (rec, sl, id, i) => { try { const v = rec.getSublistText({ sublistId: sl, fieldId: id, line: i }); return isBlank(v) ? '' : v; } catch (e) { return ''; } };

    const ymd = (d) => {
        if (isBlank(d)) return '';
        if (typeof d.getFullYear !== 'function') {
            try { d = format.parse({ value: d, type: format.Type.DATE }); } catch (e) { return ''; }
            if (!d || typeof d.getFullYear !== 'function') return '';
        }
        return String(d.getFullYear()) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    };

    const tag = (name, value) => (isBlank(value) ? `\t\t\t<${name}/>` : `\t\t\t<${name}>${esc(value)}</${name}>`);
    const block = (name, pairs) => [`\t\t<${name}>`, ...pairs.map(([k, v]) => tag(k, v)), `\t\t</${name}>`].join('\n');

    const uomCode = (txt) => {
        const s = up(txt);
        if (!s) return 'PCS';
        if (/PALLET|SKID|PLT/.test(s)) return 'PLT';
        if (/BUNDLE|BDL/.test(s)) return 'BDL';
        if (/CARTON|CTN/.test(s)) return 'CTN';
        if (/CRATE|CRT/.test(s)) return 'CRT';
        if (/BOX|BX/.test(s)) return 'BX';
        if (/PIECE|PCS|PC|EACH|EA|UNIT/.test(s)) return 'PCS';
        const code = s.replace(/[^A-Z]/g, '').slice(0, 3);
        return code || 'PCS';
    };
    const willsonUom = (code) => CONFIG.WILLSON_UOM[code] || code;   // WILLSON v3

    /** CBP MID: country/province + 3+3 name letters + 4 street digits + 3 city letters */
    const buildMid = (countryIso, province, name, addr1, city) => {
        if (isBlank(name) || isBlank(city)) return '';
        const prefix = countryIso === 'CA' ? (PROVINCE_MID[up(province)] || 'CA') : (countryIso || '');
        const words = up(name).replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter((w) => w && !MID_SKIP.includes(w));
        const namePart = words.length === 1 ? words[0].slice(0, 6) : (words[0] || '').slice(0, 3) + (words[1] || '').slice(0, 3);
        const nums = (String(addr1 || '').match(/\d+/g) || []).sort((a, b) => Number(b) - Number(a));
        const cityPart = up(city).replace(/[^A-Z]/g, '').slice(0, 3);
        return (prefix + namePart + (nums[0] || '').slice(0, 4) + cityPart).slice(0, 15);
    };

    /** NetSuite text-area address (name / street / "City ST ZIP" / Country) */
    const parseAddress = (text, knownName) => {
        const lines = brLines(text);
        const out = { name: knownName || '', a1: '', a2: '', city: '', state: '', zip: '', country: '' };
        if (!lines.length) return out;
        if (lines.length > 1 && iso(lines[lines.length - 1])) out.country = iso(lines.pop());
        let start = 0;
        if (!knownName) { out.name = lines[0]; start = 1; } else if (up(lines[0]) === up(knownName)) start = 1;
        let cityIdx = -1;
        let m = null;
        for (let i = lines.length - 1; i >= start; i--) {
            m = lines[i].match(/^(.+?)[,\s]+([A-Za-z]{2})[,\s]+(\d{5}(?:-\d{4})?|[A-Za-z]\d[A-Za-z]\s?\d[A-Za-z]\d)$/);
            if (m) { cityIdx = i; break; }
        }
        if (cityIdx >= 0) { out.city = m[1].trim(); out.state = m[2].toUpperCase(); out.zip = m[3].toUpperCase(); }
        const street = lines.slice(start, cityIdx >= 0 ? cityIdx : lines.length);
        out.a1 = street[0] || '';
        out.a2 = street.slice(1).join(', ');
        if (!out.country) out.country = /^\d{5}/.test(out.zip) ? 'US' : (/^[A-Z]\d[A-Z]/.test(out.zip) ? 'CA' : '');
        return out;
    };

    const currencyCode = (rec) => {
        const id = getV(rec, 'custbody_tc_con_ship_currency') || getV(rec, 'currency');
        if (id) {
            try {
                const r = search.lookupFields({ type: search.Type.CURRENCY, id, columns: ['symbol'] });
                if (r && /^[A-Z]{3}$/.test(r.symbol)) return r.symbol;
            } catch (e) { /* fall through */ }
        }
        const txt = up(getT(rec, 'custbody_tc_con_ship_currency') || getT(rec, 'currency'));
        if (/^[A-Z]{3}$/.test(txt)) return txt;
        if (txt.includes('CANAD')) return 'CAD';
        return 'USD';
    };

    const subsidiaryTaxId = (rec) => {
        const id = getV(rec, 'subsidiary');
        if (!id) return '';
        try {
            const sub = record.load({ type: record.Type.SUBSIDIARY, id });
            return sub.getValue({ fieldId: 'federalidnumber' }) || '';
        } catch (e) { return ''; }
    };

    /* ------------------------ WILLSON v2 helpers ------------------------- */
    const LB_TO_KG = 0.45359237;
    const FT_TO_M = 0.3048;   // WILLSON v3: 3916.20.0020 reports in metres

    // Willson PARTY_NO format: 2 digits, dash, 9 digits (EIN + '00'), e.g. 25-177897600. TODO ERIC: confirm.
    const formatTaxId = (raw) => {
        const d = String(raw || '').replace(/[^0-9]/g, '');
        if (d.length === 9) return `${d.slice(0, 2)}-${d.slice(2)}00`;
        if (d.length === 11) return `${d.slice(0, 2)}-${d.slice(2)}`;
        return d;
    };

    // Customer tax IDs are typed into the address text ("TAX ID 251778976"): pull them out of the address.
    const TAX_RE = /\b(?:FED(?:ERAL)?\s*)?(?:TAX\s*ID|EIN|IRS)\s*(?:NO\.?|#|NUMBER)?\s*[:#]?\s*([0-9][0-9\- ]{7,12}[0-9])/i;
    const splitTaxFromAddress = (a) => {
        let tax = '';
        ['a1', 'a2'].forEach((k) => {
            const m = String(a[k] || '').match(TAX_RE);
            if (m) { tax = tax || m[1]; a[k] = String(a[k]).replace(m[0], '').replace(/^[\s,]+|[\s,]+$/g, ''); }
        });
        return tax;
    };

    // Plant code (XO / XA) from a lot number prefix, or '' if the prefix is not a Trusscore plant.
    const plantFromLot = (lot) => {
        const p = up(lot).slice(0, 3);
        const hit = Object.keys(PLANTS).find((k) => PLANTS[k].lotPrefix === p);
        return hit || '';
    };

    // Lot quantities per item, per plant, from the item fulfillments linked to this CSR.
    const lotMixByItem = (csrId) => {
        const mix = {};
        try {
            const rows = query.runSuiteQL({
                query: `SELECT tl.item AS item, BUILTIN.DF(ia.inventorynumber) AS lot, ABS(ia.quantity) AS qty
                        FROM transactionline tl
                        JOIN transaction t ON t.id = tl.transaction
                        JOIN inventoryassignment ia ON ia.transaction = t.id AND ia.transactionline = tl.id
                        WHERE t.recordtype = 'itemfulfillment' AND tl.custcol_tc_related_shipping_record = ?`,
                params: [csrId]
            }).asMappedResults();
            rows.forEach((r) => {
                const plant = plantFromLot(r.lot);
                if (!plant) return;
                const k = String(r.item);
                mix[k] = mix[k] || {};
                mix[k][plant] = (mix[k][plant] || 0) + Math.abs(num(r.qty));   // fulfillment lot qty can be negative
            });
        } catch (e) {
            log.error({ title: 'Lot lookup failed (origin falls back to ship-from plant)', details: e });
        }
        return mix;
    };

    // Split one CSR line across plants in proportion to its lots (qty, value, weight, feet).
    const splitByPlant = (l, plantQty) => {
        const plants = Object.keys(plantQty).filter((p) => plantQty[p] > 0);
        const total = plants.reduce((s, p) => s + plantQty[p], 0);
        if (plants.length <= 1 || !total) return [l];
        const whole = Number.isInteger(l.qty);
        const parts = [];
        let qLeft = l.qty; let vLeft = l.value; let wLeft = l.weight; let fLeft = l.feet;
        plants.forEach((p, i) => {
            const last = i === plants.length - 1;
            const share = plantQty[p] / total;
            let q = last ? qLeft : l.qty * share;
            if (whole && !last) q = Math.round(q);
            const v = last ? vLeft : Math.round(l.value * (q / l.qty) * 100) / 100;
            const w = last ? wLeft : l.weight * (q / l.qty);
            const f = last ? fLeft : l.feet * (q / l.qty);
            qLeft -= q; vLeft = Math.round((vLeft - v) * 100) / 100; wLeft -= w; fLeft -= f;
            if (q > 0) parts.push(Object.assign({}, l, { qty: q, value: v, weight: w, feet: f, origin: p, mid: PLANTS[p].mid }));
        });
        return parts.length ? parts : [l];
    };

    // TC + 8 digits. Fallback while the counter is not set up: built from the CSR internal id, unique per CSR.
    const masterBillFromId = (rec) => CONFIG.MASTER_BILL_PREFIX + String(rec.id).replace(/[^0-9]/g, '').slice(-8).padStart(8, '0');
    // WILLSON v3: once the counter is set up, each CSR gets the next TC######## once and keeps it,
    // so clicking the button again re-uses the same number instead of burning a new one.
    // Two users clicking at the same moment: NetSuite refuses to save a counter row that changed after it
    // was loaded (RCRD_HAS_BEEN_CHANGED), so we reload and try again. No two CSRs can get the same number.
    const COUNTER_TRIES = 5;
    const masterBillFor = (rec) => {
        if (!CONFIG.MASTER_BILL_FIELD || !CONFIG.COUNTER_RECORD_TYPE || !CONFIG.COUNTER_RECORD_ID || !CONFIG.COUNTER_FIELD) return masterBillFromId(rec);
        const stored = getV(rec, CONFIG.MASTER_BILL_FIELD);
        if (stored) return String(stored);
        let next = 0;
        for (let attempt = 1; attempt <= COUNTER_TRIES; attempt++) {
            try {
                const counter = record.load({ type: CONFIG.COUNTER_RECORD_TYPE, id: CONFIG.COUNTER_RECORD_ID });
                next = num(counter.getValue({ fieldId: CONFIG.COUNTER_FIELD })) + 1;
                counter.setValue({ fieldId: CONFIG.COUNTER_FIELD, value: next });
                counter.save();
                break;
            } catch (e) {
                if (e && e.name === 'RCRD_HAS_BEEN_CHANGED' && attempt < COUNTER_TRIES) continue;
                throw e;
            }
        }
        const mb = CONFIG.MASTER_BILL_PREFIX + String(next).padStart(8, '0');
        record.submitFields({ type: rec.type, id: rec.id, values: { [CONFIG.MASTER_BILL_FIELD]: mb } });
        return mb;
    };

    const MASTER_BILL_TOKEN = '__TC_MASTER_BILL__';   // WILLSON v3: swapped for the real number in onRequest

    /* --------------------- item record (manufacturer) -------------------- */
    const ITEM_COLS = ['itemid', 'manufacturer', 'manufactureraddr1', 'manufacturercity', 'manufacturerstate', 'countryofmanufacture', 'mpn'];
    const itemCache = {};
    const pick = (r, k) => {
        const x = r[k];
        if (Array.isArray(x)) return x.length ? { value: x[0].value, text: x[0].text } : { value: '', text: '' };
        return { value: isBlank(x) ? '' : x, text: isBlank(x) ? '' : x };
    };
    const getItemInfo = (id) => {
        if (!id) return { partNo: '', mpn: '', mid: '' };
        if (itemCache[id]) return itemCache[id];
        const cols = CONFIG.ITEM_MID_FIELD ? ITEM_COLS.concat([CONFIG.ITEM_MID_FIELD]) : ITEM_COLS;
        let r = {};
        try {
            r = search.lookupFields({ type: search.Type.ITEM, id, columns: cols });
        } catch (e) {
            cols.forEach((c) => {
                try { Object.assign(r, search.lookupFields({ type: search.Type.ITEM, id, columns: [c] })); } catch (x) { /* skip */ }
            });
        }
        const ctry = pick(r, 'countryofmanufacture');
        const country = iso(ctry.value) || iso(ctry.text);
        let mid = CONFIG.ITEM_MID_FIELD ? up(pick(r, CONFIG.ITEM_MID_FIELD).value) : '';
        if (!mid) {
            mid = buildMid(country || 'CA', pick(r, 'manufacturerstate').value, pick(r, 'manufacturer').value,
                pick(r, 'manufactureraddr1').value, pick(r, 'manufacturercity').value);
        }
        const itemid = String(pick(r, 'itemid').value || '');
        itemCache[id] = {
            partNo: up(itemid.split(':').pop()),
            mpn: up(pick(r, 'mpn').value),
            mid
        };
        return itemCache[id];
    };

    const findLineSublist = (rec) => {
        const lists = rec.getSublists ? rec.getSublists() : [];
        for (const sl of lists) {
            try {
                const f = rec.getSublistFields({ sublistId: sl }) || [];
                if (f.includes('custcol_tc_item')) return sl;
            } catch (e) { /* ignore */ }
        }
        return 'line';
    };

    /* ----------------------------- builder ------------------------------ */
    const buildXml = (rec) => {
        const invNo = getV(rec, 'tranid') || String(rec.id);
        const invDate = ymd(getV(rec, 'custbody_tc_actual_ship_date')) || ymd(getV(rec, 'custbody_tc_schedule_shipment_date')) || ymd(getV(rec, 'trandate'));
        const etaDate = invDate;   // WILLSON v2: guide = date goods cross the border, i.e. ship date (was expected DELIVERY date)
        // WILLSON v3: placeholder only. The real Master Bill is assigned in onRequest after the checks pass,
        // so a CSR that is blocked never takes a number from the counter.
        const masterBill = MASTER_BILL_TOKEN;
        const mot = chk(getV(rec, 'custbody_tc_rail')) ? '20' : chk(getV(rec, 'custbody_tc_ocean')) ? '11' : chk(getV(rec, 'custbody_tc_air')) ? '40' : '30';

        // Exporter / ship-from = shipping location (Trusscore Alberta Inc.)
        const exp = {
            name: getV(rec, 'custbody_tc_ship_loc_addressee'),
            a1: getV(rec, 'custbody_tc_ship_loc_addr1'),
            city: getV(rec, 'custbody_tc_ship_loc_city'),
            prov: getV(rec, 'custbody_tc_ship_loc_province'),
            country: iso(getV(rec, 'custbody_tc_ship_loc_country')) || 'CA'
        };
        const countryExport = exp.country;
        let originProv = PROVINCE_MID[up(exp.prov)] || '';
        // WILLSON v2: fall back on the location name if the province field is blank
        if (!originProv) originProv = /CALGARY|ALBERTA/.test(up(exp.name) + ' ' + up(exp.city)) ? 'XA' : 'XO';
        const shipPlant = PLANTS[originProv] || PLANTS.XO;
        const custNo = shipPlant.custNo;          // WILLSON v2: was 'XXXXXX'
        const trusscoreMid = shipPlant.mid;       // WILLSON v2: Willson's exact MID (was built by formula)

        const currency = currencyCode(rec);
        const freight = 0;   // WILLSON v2: no deductions (Eric). Was the CSR customer freight when the freight box was ticked.
        const related = chk(getV(rec, 'custbody_ts_related')) ? 'Y' : 'N';
        const poNo = brLines(getV(rec, 'custbody_tc_other_deliver_information')).join(', ');

        // ---------- lines ----------
        const sl = findLineSublist(rec);
        const count = rec.getLineCount({ sublistId: sl });
        const raw = [];
        const noValueLines = [];   // WILLSON v3: product lines dropped only because they have no market value
        let crates = 0;
        for (let i = 0; i < count; i++) {
            if (chk(lineV(rec, sl, 'custcol_ds_remove', i))) continue;
            const qty = num(lineV(rec, sl, 'custcol_tc_shipping_qty', i));
            const unit = num(lineV(rec, sl, 'custcol_tc_market_value', i));
            const value = num(lineV(rec, sl, 'custcol_tc_extended_market_value', i)) || unit * qty;
            crates += num(lineV(rec, sl, 'custcol_tc_crate_size', i));
            if (!qty) continue;
            if (!value) {
                // Fee lines (CRATING, BOXFEE = product group "Non Inventory Items", or no HS code) are skipped quietly.
                // Any other line with no market value is reported, so goods can't silently drop out of the file.
                const isFee = !lineV(rec, sl, 'custcol_line_hs_code', i) || /NON INVENTORY/.test(up(lineT(rec, sl, 'custcol_tc_product_group', i)));
                if (!isFee) noValueLines.push(`CSR line ${i + 1} (${up(String(lineT(rec, sl, 'custcol_tc_item', i)).split(':').pop())}, qty ${qty})`);
                continue;
            }

            const itemId = lineV(rec, sl, 'custcol_tc_item', i);
            const item = getItemInfo(itemId);
            const originTxt = lineT(rec, sl, 'custcol_tc_cntry_of_orig', i);
            const originIso = iso(originTxt) || countryExport;
            raw.push({
                itemId: String(itemId),   // WILLSON v2: needed for the lot lookup
                partNo: item.partNo || up(String(lineT(rec, sl, 'custcol_tc_item', i)).split(':').pop()),
                vendorPart: '',   // WILLSON v2: guide = repeat PART_NO (filled below)
                mid: item.mid || trusscoreMid,
                origin: originIso === 'CA' ? originProv : originIso,
                weight: num(lineV(rec, sl, 'custcol_tc_total_item_weight', i)),
                qty, value,
                uom: uomCode(lineT(rec, sl, 'custcol_tc_ship_unit', i)),
                hts: String(lineV(rec, sl, 'custcol_line_hs_code', i)).replace(/[^0-9]/g, ''),
                spi: isBlank(lineV(rec, sl, 'custcol_tc_orig_criterion', i)) ? '' : 'S',
                desc: up(lineV(rec, sl, 'memo', i) || lineV(rec, sl, 'custcol_tc_bol_description', i) || lineT(rec, sl, 'custcol_tc_item', i)),
                group: up(lineT(rec, sl, 'custcol_bol_group', i) || lineT(rec, sl, 'custcol_tc_product_group', i)),
                feet: num(lineV(rec, sl, 'custcol_tc_linear_feet', i)),
                cartons: num(lineV(rec, sl, 'custcol_tc_crate_size', i))
            });
        }

        // WILLSON v2: origin per line from lot numbers (TCA = Calgary/XA, TCC = Palmerston/XO).
        // Lines with lots from both plants are split into one line per plant.
        const lotMix = lotMixByItem(rec.id);
        const byLot = [];
        raw.forEach((l) => {
            const canadian = l.origin === originProv || l.origin === 'CA' || /^X[A-Z]$/.test(l.origin);
            const mix = lotMix[l.itemId];
            if (canadian && mix) {
                splitByPlant(l, mix).forEach((p) => {
                    if (p === l) { const only = Object.keys(mix)[0]; p = Object.assign({}, l, { origin: only, mid: PLANTS[only].mid }); }
                    byLot.push(p);
                });
            } else if (canadian) {
                const o = CONFIG.NO_LOT_ORIGIN === 'SHIP_FROM' ? originProv : l.origin;
                byLot.push(Object.assign({}, l, { origin: o, mid: (PLANTS[o] || shipPlant).mid }));
            } else {
                byLot.push(l);   // foreign-made item: keep its own country and item MID
            }
        });
        byLot.forEach((l) => { l.vendorPart = l.partNo; });

        let lines = byLot;
        if (CONFIG.GROUP_LINES_BY_BOL_GROUP) {
            const map = new Map();
            byLot.forEach((l) => {
                const key = l.group + '|' + l.hts + '|' + l.origin;   // WILLSON v2: never merge different origins
                if (!map.has(key)) map.set(key, Object.assign({}, l, { qty: 0, value: 0, weight: 0, feet: 0, cartons: 0, desc: l.group || l.desc, partNo: '', vendorPart: '' }));
                const g = map.get(key);
                g.qty += l.qty; g.value += l.value; g.weight += l.weight; g.feet += l.feet; g.cartons += l.cartons;
                if (g.mid !== l.mid) g.mid = trusscoreMid;
            });
            lines = Array.from(map.values());
        }

        const keyMid = trusscoreMid;   // WILLSON v2: shipping plant MID on every key (was the items' MID when shared)

        const totQty = lines.reduce((s, l) => s + l.qty, 0);
        const totValue = lines.reduce((s, l) => s + l.value, 0);
        const grossWeight = num(getV(rec, 'custbody_ds_final_cal_weight')) || lines.reduce((s, l) => s + l.weight, 0);
        const pkgCount = num(getV(rec, 'custbodycustbody_tc_number_pkgs')) || crates;
        const pkgUom = willsonUom('PKG');   // WILLSON v3: Eric wants PK
        const groups = Array.from(new Set(raw.map((l) => l.group).filter(Boolean)));
        // WILLSON v3: Commodity is free text and some CSRs just say "Yes"; ignore yes/no style values
        const commodity = up(getV(rec, 'custbody_tc_commodity'));
        const commodityOk = commodity && !/^(Y|YES|N|NO|T|F|TRUE|FALSE|N\/A|NA)$/.test(commodity);
        const descGoods = ((commodityOk ? commodity : '') || groups.join(', ') || 'PVC PROFILES').slice(0, 70);
        const headerUom = willsonUom(lines.length ? lines[0].uom : 'PCS');   // WILLSON v3: Eric wants CT, not CRT

        // ---------- parties ----------
        const by = {
            name: getV(rec, 'custbody_tc_sub_addressee'),
            a1: getV(rec, 'custbody_tc_sub_addr1'),
            a2: getV(rec, 'custbody_tc_sub_addr2'),
            city: getV(rec, 'custbody_tc_sub_city'),
            state: getV(rec, 'custbody_tc_sub_state'),
            zip: getV(rec, 'custbody_tc_sub_zipcode'),
            country: iso(getV(rec, 'custbody_tc_sub_country'))
        };
        const uc = parseAddress(getV(rec, 'custbody_tc_delivery_address'), getV(rec, 'custbody_tc_delivery_name'));
        // WILLSON v2: tax ID typed into the address ("TAX ID 251778976") moves to PARTY_NO
        const ucTaxInAddr = splitTaxFromAddress(uc);
        const ucTax = formatTaxId(getV(rec, 'custbodycustbody_tc_consignee_tax_id') || getV(rec, 'custbody_tc_consignee_tax_id') || ucTaxInAddr);
        let buyer = by;
        let byTax;
        if (CONFIG.BUYER_SOURCE === 'CUSTOMER') {
            // WILLSON v2: buyer = the US customer (importer on our USMCA form), not the Trusscore subsidiary
            buyer = uc;
            byTax = formatTaxId(getV(rec, 'custbodycustbody_tc_buyer_tax_id') || getV(rec, 'custbody_tc_buyer_tax_id')) || ucTax;
        } else {
            byTax = formatTaxId(getV(rec, 'custbodycustbody_tc_buyer_tax_id') || getV(rec, 'custbody_tc_buyer_tax_id') || subsidiaryTaxId(rec));
        }
        const destState = up(uc.state);   // WILLSON v2: DESTINATION_STATE

        const key = [['MANUFACTURER_ID', keyMid], ['COMM_INV_NO', invNo], ['DATE_INVOICE', invDate]];
        const party = (q, a, tax) => block('EDI_INVOICE_PARTY', [
            ...key,
            ['COMM_INV_LINE_NO', '0'],
            ['PARTIES_QUALIFIER', q],
            ['NAME', up(a.name)],
            ['ADDRESS_1', up(a.a1)],
            ['ADDRESS_2', up(a.a2)],
            ['CITY', up(a.city)],
            ['COUNTRY_SUBENTITY', up(a.state)],
            ['ZIP', up(a.zip)],
            ['COUNTRY', a.country],
            ['PARTY_NO', tax]
        ]);

        const out = [
            '<?xml version="1.0" encoding="utf-8"?>',
            '<SHIPMENT>',
            '\t<SHIPMENT_MAIN>',
            '\t\t<ACTION>ADD</ACTION>',
            block('DASHBOARD_WORK_MGMT', [
                ['TRANSACTION_TYPE_CD', 'EDI'],
                ['PROCESS_CD', 'U'],
                ['TRANSACTION_STATUS_CD', 'NOT STARTED'],
                ['CREATED_BY', CONFIG.CREATED_BY],
                ['CUST_NO', custNo],
                ['DIVISION_NO', CONFIG.DIVISION_NO],
                ['DIST_PORT_ENTRY', ''],
                ['BROKER_FILER', CONFIG.BROKER_FILER],
                ['MOT', mot],
                ['MANUFACTURER_ID', keyMid],
                ['COMM_INV_NO', invNo],
                ['DATE_INVOICE', invDate],
                ['MASTER_BILL', masterBill],
                ['SUB_BILL', ''],
                ['SUB_SUB_BILL', ''],
                ['SCAC', ''],
                ['MATCH_ENTRY', masterBill],
                ['NOTE', '']
            ]),
            // WILLSON v2: rebuilt in Willson's sample order; added SUB_BILL, LOCATION, DESTINATION_STATE;
            // CARRIER blank (guide: repeat SCAC, which is blank); CHARGES 200; arrival = ship date
            block('EDI_SHIPMENT_HEADER', [
                ['MASTER_BILL', masterBill],
                ['SUB_BILL', ''],
                ['SUB_SUB_BILL', ''],
                ['MATCH_ENTRY', masterBill],
                ['SCAC', ''],
                ['CUST_NO', custNo],
                ['DATE_EST_ARRIVAL', etaDate],
                ['MOT', mot],
                ['MOT_ALPHA', mot],
                ['DIST_PORT', ''],
                ['DIST_PORT_ENTRY', ''],
                ['COUNTRY_EXPORT', countryExport],
                ['WEIGHT_GROSS', dec(grossWeight, 2)],
                ['UOM_WEIGHT', 'LB'],
                ['CARRIER', ''],
                ['DESC_OF_GOODS', descGoods],
                ['VALUE_US', money(totValue)],
                ['CHARGES', CONFIG.CHARGES],
                ['CUST_REF', invNo],
                ['DATE_ARRIVAL', etaDate],
                ['FIRMS_CODE', ''],
                ['ENTRY_FILER_CODE', CONFIG.ENTRY_FILER_CODE],
                ['AII_TRANSACTION', 'N'],
                ['LOCATION', ''],
                ['CERTIFICATION_ES', 'N'],
                ['CERTIFICATION_CR', 'Y'],
                ['CERTIFICATION_CR_ES', 'N'],
                ['AEI_UPLOAD', 'N'],
                ['NON_ID_LIVE_ENTRY', 'N'],
                ['RLF_TRANSACTION', 'N'],
                ['DIVISION_NO', CONFIG.DIVISION_NO],
                ['DESTINATION_STATE', destState],
                ['PIECE_COUNT', pkgCount ? dec(pkgCount, 0) : ''],
                ['UOM', pkgUom]
            ]),
            block('EDI_SHIPMENT_HEADER_AUX', [
                ['MASTER_BILL', masterBill],
                ['SUB_BILL', ''],
                ['SUB_SUB_BILL', ''],
                ['MATCH_ENTRY', masterBill],
                ['SHIPPING_COUNTRY', countryExport],
                ['BILL_TO_CUST', custNo]
            ]),
            block('EDI_SHIPMENT_ID', [
                ['MASTER_BILL', masterBill],
                ['SUB_BILL', ''],
                ['SUB_SUB_BILL', ''],
                ['SEQ_NO', '1'],
                ['SCAC', ''],
                ['MASTER_BILL_ADDL', ''],
                ['QTY', pkgCount ? dec(pkgCount, 0) : ''],
                ['UOM', pkgUom]
            ]),
            // WILLSON v2: rebuilt in Willson's sample order; removed 12 fields not in Willson's format;
            // added DISCOUNT / MISC_DISCOUNT; freight 0 and deductions N hard-coded
            block('EDI_INVOICE_HEADER', [
                ...key,
                ['MASTER_BILL', masterBill],
                ['MATCH_ENTRY', masterBill],
                ['CUST_NO', custNo],
                ['INVOICE_TYPE', 'IN'],
                ['CURRENCY', currency],
                ['NO_INVOICE_LINES', String(lines.length)],
                ['TOT_INVOICE_VALUE', money(totValue)],
                ['FREIGHT_AMOUNT', '0'],
                ['PRO_RATE_FREIGHT_AMT', 'N'],
                ['PRO_RATE_MISC_DISCOUNT', 'N'],
                ['PRO_RATE_CASH_DISCOUNT', 'N'],
                ['CUST_REF', invNo],
                ['QTY', dec(totQty, 2)],
                ['UOM', headerUom],
                ['DEDUCT_BROKERAGE', 'N'],
                ['DEDUCT_DUTY_FEES', 'N'],
                ['DISCOUNT', ''],
                ['MISC_DISCOUNT', ''],
                ['PURCHASE_ORDER_NO', up(poNo).slice(0, 35)],   // TODO ERIC: guide says repeat COMM_INV_NO
                ['USER_FLD1', ''],
                ['USER_FLD2', '']
            ])
        ];

        // WILLSON v2: rebuilt in Willson's sample order; removed 15 fields not in Willson's format;
        // MANUFACTURER_ID2 = plant that made it; VENDOR_PART_NO = PART_NO; reporting units from tariff list
        lines.forEach((l, idx) => {
            const uoms = CONFIG.TARIFF_UOM[l.hts] || [];
            const repQty = (u) => (u === 'KG' ? dec(l.weight * LB_TO_KG, 2) : u === 'NO' ? dec(l.qty, 2) : u === 'M' ? dec(l.feet * FT_TO_M, 2) : '');   // WILLSON v3: M added
            out.push(block('EDI_INVOICE_LINES', [
                ['MANUFACTURER_ID', keyMid],
                ['MANUFACTURER_ID2', l.mid],
                ['COMM_INV_NO', invNo],
                ['DATE_INVOICE', invDate],
                ['COMM_INV_LINE_NO', String(idx + 1)],
                ['PART_NO', l.partNo],
                ['VENDOR_PART_NO', l.vendorPart],
                ['COUNTRY_ORIGIN', l.origin],
                ['COUNTRY_EXPORT', countryExport],
                ['QTY_COMMERCIAL', dec(l.qty, 2)],
                ['UOM_COMMERCIAL', willsonUom(l.uom)],   // WILLSON v3
                ['UNIT_PRICE', dec(l.qty ? l.value / l.qty : 0, 5)],
                ['TARIFF_NO', l.hts],
                ['VALUE_FOREIGN', money(l.value)],
                ['QTY_1_CLASS', uoms[0] ? repQty(uoms[0]) : ''],
                ['UOM_1_CLASS', uoms[0] || ''],
                ['QTY_2_CLASS', uoms[1] ? repQty(uoms[1]) : ''],
                ['UOM_2_CLASS', uoms[1] || ''],
                ['QTY_3_CLASS', uoms[2] ? repQty(uoms[2]) : ''],
                ['UOM_3_CLASS', uoms[2] || ''],
                ['RELATED_PARTIES', related],
                ['SPI_PRIMARY', l.spi],
                ['NUMBER_PRICE_UNITS', dec(l.qty, 2)],
                ['DESC_1_CI', l.desc.slice(0, 70)],
                ['UNIT_PRICE_BASIS', '1'],
                ['NO_PRICE_UNITS', dec(l.qty, 2)],
                ['ITEM_AMOUNT', money(l.value)],
                ['QTY_1_COMM_INV', dec(l.qty, 2)]
            ]));
        });

        out.push(party('BY', buyer, byTax));
        out.push(party('UC', uc, ucTax));
        // WILLSON v2: ST (ship-to) party removed, Eric said to disregard it
        out.push(block('EDI_INVOICE_PARTY', [
            ...key,
            ['COMM_INV_LINE_NO', '0'],
            ['PARTIES_QUALIFIER', 'SE'],
            ['CUST_NO', custNo]
        ]));
        out.push('\t</SHIPMENT_MAIN>');
        out.push('</SHIPMENT>');
        // WILLSON v3: problems Willson would reject. With STRICT on, no file is made and the list is shown instead.
        const problems = [];
        const TAX_OK = /^\d{2}-\d{9}$/;   // NN-NNNNNNN00 after formatTaxId (9-digit IRS number)
        noValueLines.forEach((n) => problems.push(`${n}: has a shipping quantity but no Market Value, so it was left out. Fill in Market Value on the CSR line.`));
        if (!lines.length) problems.push(`No invoice lines: no CSR line has both a shipping quantity and a market value.`);
        else if (totValue <= 0) problems.push(`Total invoice value is 0.`);
        if (grossWeight <= 0) problems.push(`Gross weight is 0. Fill in the final calculated weight or the line item weights on the CSR.`);
        if (byTax && !TAX_OK.test(byTax)) problems.push(`Buyer (BY) tax ID "${byTax}" is not a valid 9-digit IRS number.`);
        if (ucTax && !TAX_OK.test(ucTax)) problems.push(`Consignee (UC) tax ID "${ucTax}" is not a valid 9-digit IRS number.`);
        if (!byTax) problems.push(`Buyer (BY) has no tax ID / IRS number. Willson requires it. Add it to the CSR Buyer Tax ID field, or type "TAX ID 123456789" in the delivery address.`);
        if (totValue > 2500 && !ucTax) problems.push(`Consignee (UC) has no tax ID and the invoice is over $2,500. Add it to the CSR Consignee Tax ID field, or type "TAX ID 123456789" in the delivery address.`);
        lines.forEach((l, idx) => {
            const n = `Line ${idx + 1} (${l.partNo})`;
            if (!/^\d{10}$/.test(l.hts)) problems.push(`${n}: HTS "${l.hts || 'blank'}" is not 10 digits.`);
            else if (!CONFIG.TARIFF_UOM[l.hts]) problems.push(`${n}: HTS ${l.hts} has no reporting units set up in the script (check it is valid in Willson's tariff list).`);
            if (CONFIG.PGA_HTS[l.hts]) problems.push(`${n}: HTS ${l.hts} has PGA flag ${CONFIG.PGA_HTS[l.hts]}; PGA data is needed before this can be sent.`);
            if ((CONFIG.TARIFF_UOM[l.hts] || []).includes('M') && !l.feet) problems.push(`${n}: HTS ${l.hts} reports in metres but the line has no linear feet.`);
        });
        return { xml: out.join('\n') + '\n', invNo, problems };
    };

    /* ------------------------------ entry ------------------------------- */
    const onRequest = (context) => {
        const recId = context.request.parameters.recid;
        const recType = context.request.parameters.rectype || 'customtransaction118';
        try {
            if (!recId) throw new Error('Missing recid parameter.');
            const rec = record.load({ type: recType, id: recId });
            const { xml, invNo, problems } = buildXml(rec);
            if (problems.length) log.audit({ title: `Willson XML checks for ${invNo}`, details: problems.join(' | ') });
            if (CONFIG.STRICT && problems.length) {
                // WILLSON v3: show why, instead of a file Willson would reject
                context.response.write(`<html><body style="font-family:Arial;font-size:14px"><h3>Customs XML not created for ${esc(invNo)}</h3>`
                    + `<p>Fix these first:</p><ul>${problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></body></html>`);
                return;
            }
            // WILLSON v3: take a Master Bill number only now, when the XML is actually being created
            const finalXml = xml.split(MASTER_BILL_TOKEN).join(masterBillFor(rec));
            const f = file.create({
                name: `CSR_${String(invNo).replace(/[^A-Za-z0-9_-]/g, '_')}_customs.xml`,
                fileType: file.Type.XMLDOC,
                contents: finalXml,
                encoding: file.Encoding.UTF8
            });
            if (CONFIG.SAVE_TO_FOLDER_ID) { f.folder = CONFIG.SAVE_TO_FOLDER_ID; f.save(); }
            context.response.writeFile({ file: f, isInline: false });
        } catch (e) {
            log.error({ title: 'CSR customs XML failed', details: e });
            context.response.write(`Could not build customs XML for CSR ${recId}: ${e.message || e}`);
        }
    };

    return { onRequest };
});