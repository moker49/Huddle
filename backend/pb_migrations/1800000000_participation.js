migrate(app => {
  const huddles = app.findCollectionByNameOrId("huddles");
  huddles.fields.add(new TextField({name:"participation",max:1000000,hidden:true}));
  app.save(huddles);
}, app => {
  const huddles = app.findCollectionByNameOrId("huddles");
  huddles.fields.removeByName("participation");
  app.save(huddles);
});
