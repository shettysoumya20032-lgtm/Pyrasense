/** The contents of the shipped database, put into the build by server/online.mjs. Null except in the online version. */
declare module 'virtual:pyrasense-snapshot' {
  const snapshot: import('../server/pyrasenseDb.mjs').DbBootstrap | null;
  export default snapshot;
}
