// An empty local scratchpad is available before a QQ account connects.
window.QQDemo = {
  self: { id: 'demo-self', name: '我', initials: '我' },
  chats: [
    { id: 'g:demo-room', type: 'group', name: '演示群聊', initials: '群', subtitle: '本地演示', unread: 0, messages: [] },
    { id: 'u:demo-friend', type: 'friend', name: '演示好友', initials: '友', subtitle: '本地演示', unread: 0, messages: [] }
  ]
};
