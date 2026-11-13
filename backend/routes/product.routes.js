const express=require('express');
const { createProduct, updateProduct, deleteProduct, getAllProduct} = require('../controllers/product.controller');
const routes=express.Router();
const upload=require('../middlewares/upload')
const authMiddleware=require('../middlewares/auth.middlewares');
const authRoles=require('../middlewares/role.middlewares');

// Only admins can create, update or delete products
const adminOnly=[authMiddleware,authRoles('admin')];

routes.post('/upload',adminOnly,upload.array("images",10),createProduct)
routes.put('/update/:id',adminOnly,upload.array("images",5),updateProduct)
routes.delete('/delete/:id',adminOnly,deleteProduct);
routes.get('/all',getAllProduct);



module.exports =routes;