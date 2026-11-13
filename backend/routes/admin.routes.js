const express = require('express');
const authMiddleware = require('../middlewares/auth.middlewares');
const authRoles = require('../middlewares/role.middlewares');
const {
  getStats,
  getAllOrders,
  getOrderById,
  updateOrderStatus,
  verifyPayment,
  updateOrderMeta,
  refundOrder,
  getInventory,
  updateInventory,
  getStockHistory,
  getAdminProducts,
  listCategories,
  createCategory,
  updateCategory,
  deleteCategory,
  getReviews,
  deleteReview,
} = require('../controllers/admin.controller');

const routes = express.Router();

// Every admin route requires a logged-in admin
routes.use(authMiddleware, authRoles('admin'));

routes.get('/stats', getStats);
routes.get('/orders', getAllOrders);
routes.get('/orders/:orderId', getOrderById);
routes.patch('/orders/:orderId/status', updateOrderStatus);
routes.patch('/orders/:orderId/payment', verifyPayment);
routes.patch('/orders/:orderId/meta', updateOrderMeta);
routes.post('/orders/:orderId/refund', refundOrder);

routes.get('/inventory', getInventory);
routes.patch('/inventory/:productId', updateInventory);
routes.get('/inventory/:productId/history', getStockHistory);

routes.get('/products', getAdminProducts);

routes.get('/categories', listCategories);
routes.post('/categories', createCategory);
routes.patch('/categories/:id', updateCategory);
routes.delete('/categories/:id', deleteCategory);

routes.get('/reviews', getReviews);
routes.delete('/reviews/:productId/:feedbackId', deleteReview);

module.exports = routes;
