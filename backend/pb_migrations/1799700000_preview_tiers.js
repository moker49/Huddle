migrate(app => {
  const media = app.findCollectionByNameOrId("media");
  media.fields.getByName("preview").mimeTypes = ["image/jpeg","image/webp","image/png"];
  media.fields.add(new FileField({name:"detail",protected:true,maxSelect:1,maxSize:180*1024,mimeTypes:["image/webp","image/png"]}));
  media.fields.add(new TextField({name:"instant",max:2755}));
  app.save(media);
}, app => {
  const media = app.findCollectionByNameOrId("media");
  media.fields.removeByName("detail");
  media.fields.removeByName("instant");
  media.fields.getByName("preview").mimeTypes = ["image/jpeg"];
  app.save(media);
});
