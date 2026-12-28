exports.activate = context => {
  context.registerActions(require('./actions'));
  context.registerView({
    html: '<p>Example</p>',
    actions: { echo: params => params },
  });
};
