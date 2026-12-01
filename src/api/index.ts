import * as auth from './auth';
import * as settings from './settings';
import * as users from './users';
import * as medicines from './medicines';
import * as sales from './sales';
import * as customers from './customers';
import * as returns from './returns';
import * as suppliers from './suppliers';
import * as purchases from './purchases';
import * as purchaseOrders from './purchaseOrders';
import * as stocktake from './stocktake';
import * as supplierReturns from './supplierReturns';
import * as dashboard from './dashboard';
import * as alerts from './alerts';
import * as reports from './reports';
import * as deliveries from './deliveries';
import * as supplierPortal from './supplierPortal';
import * as chat from './chat';
import * as invoiceScan from './invoiceScan';

export const api = {
  auth: {
    login: auth.login,
    registerLocalAccount: auth.registerLocalAccount,
    changePassword: auth.changePassword,
  },
  settings: {
    getAll: settings.getAll,
    update: settings.update,
  },
  users: {
    list: users.list,
    create: users.create,
    update: users.update,
    resetPassword: users.resetPassword,
  },
  medicines: {
    list: medicines.list,
    get: medicines.get,
    create: medicines.create,
    update: medicines.update,
    deactivate: medicines.deactivate,
    searchStock: medicines.searchStock,
    batches: medicines.batches,
  },
  sales: {
    searchStock: sales.searchStock,
    create: sales.create,
    list: sales.list,
    get: sales.get,
    void: sales.voidSale,
    parkCart: sales.parkCart,
  },
  customers: {
    list: customers.list,
    profile: customers.profile,
    create: customers.create,
    update: customers.update,
    deactivate: customers.deactivate,
    collectDue: customers.collectDue,
    history: customers.history,
  },
  returns: {
    list: returns.list,
    create: returns.create,
  },
  suppliers: {
    list: suppliers.list,
    create: suppliers.create,
    update: suppliers.update,
    deactivate: suppliers.deactivate,
    recordPayment: suppliers.recordPayment,
    listPayments: suppliers.listPayments,
  },
  purchases: {
    list: purchases.list,
    get: purchases.get,
    create: purchases.create,
  },
  invoiceScan: {
    savePickedImage: invoiceScan.savePickedImage,
    extract: invoiceScan.extract,
    list: invoiceScan.list,
    get: invoiceScan.get,
    confirm: invoiceScan.confirm,
    discard: invoiceScan.discard,
    startManual: invoiceScan.startManual,
  },
  purchaseOrders: {
    list: purchaseOrders.list,
    create: purchaseOrders.create,
    get: purchaseOrders.get,
    receive: purchaseOrders.receive,
  },
  stocktake: {
    list: stocktake.list,
    create: stocktake.create,
    get: stocktake.get,
    addLine: stocktake.addLine,
    post: stocktake.post,
  },
  supplierReturns: {
    list: supplierReturns.list,
    medicinesFor: supplierReturns.medicinesFor,
    batchesFor: supplierReturns.batchesFor,
    create: supplierReturns.create,
  },
  dashboard: {
    summary: dashboard.summary,
  },
  alerts: {
    lowStock: alerts.lowStock,
    expiry: alerts.expiry,
  },
  reports: {
    salesTrend: reports.salesTrend,
    topMedicines: reports.topMedicines,
    stockValuation: reports.stockValuation,
    purchaseSummary: reports.purchaseSummary,
    profitSummary: reports.profitSummary,
    payablesAging: reports.payablesAging,
    slowMoving: reports.slowMoving,
    reorderSuggestions: reports.reorderSuggestions,
  },
  deliveries: {
    list: deliveries.list,
    create: deliveries.create,
    updateStatus: deliveries.updateStatus,
    riders: deliveries.riders,
  },
  supplierPortal: {
    summary: supplierPortal.summary,
    purchases: supplierPortal.purchases,
    payments: supplierPortal.payments,
    customers: supplierPortal.customers,
  },
  chat: {
    listPeers: chat.listPeers,
    listThreads: chat.listThreads,
    openDm: chat.openDm,
    getMessages: chat.getMessages,
    send: chat.send,
    whatsappUrl: chat.whatsappUrl,
    markRead: chat.markRead,
  },
};

export type Api = typeof api;