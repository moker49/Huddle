migrate(app => {
  const memberships = app.findCollectionByNameOrId("memberships");
  memberships.fields.add(new TextField({name:"returnInvite",max:2048,hidden:true}));
  app.save(memberships);
}, app => {
  const memberships = app.findCollectionByNameOrId("memberships");
  memberships.fields.removeByName("returnInvite");
  app.save(memberships);
});
