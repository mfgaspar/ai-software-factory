/** IPC channel names shared by main and preload. */
export const IPC = {
  serversGet: 'compose:servers:get',
  serversSet: 'compose:servers:set',
  tokensGet: 'compose:tokens:get',
  tokensSet: 'compose:tokens:set',
  tokensClear: 'compose:tokens:clear',
  authSignIn: 'compose:auth:signIn',
  authRefresh: 'compose:auth:refresh',
  notificationsShow: 'compose:notifications:show',
  openExternal: 'compose:openExternal',
} as const
