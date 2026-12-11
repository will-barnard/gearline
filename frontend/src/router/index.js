import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '@/stores/auth'

const routes = [
  {
    path: '/login',
    name: 'Login',
    component: () => import('@/views/LoginView.vue'),
    meta: { public: true, title: 'Sign in' }
  },
  {
    path: '/',
    component: () => import('@/layouts/AppLayout.vue'),
    meta: { requiresAuth: true },
    children: [
      { path: '', redirect: '/dashboard' },
      { path: 'dashboard', name: 'Dashboard', component: () => import('@/views/DashboardView.vue'), meta: { title: 'Dashboard' } },
      { path: 'products', name: 'Products', component: () => import('@/views/ProductsView.vue'), meta: { title: 'Products' } },
      { path: 'products/sku-audit', name: 'SkuAudit', component: () => import('@/views/SkuAuditView.vue'), meta: { title: 'SKU Audit' } },
      { path: 'products/:id', name: 'ProductDetail', component: () => import('@/views/ProductDetailView.vue'), meta: { title: 'Product' } },
      { path: 'listings', name: 'Listings', component: () => import('@/views/ListingsView.vue'), meta: { title: 'Listings' } },
      { path: 'orders', name: 'Orders', component: () => import('@/views/OrdersView.vue'), meta: { title: 'Orders' } },
      { path: 'marketplaces', name: 'Marketplaces', component: () => import('@/views/MarketplacesView.vue'), meta: { title: 'Marketplaces' } },
      { path: 'sync', name: 'SyncActivity', component: () => import('@/views/SyncActivityView.vue'), meta: { title: 'Sync Activity' } },
      { path: 'audit', name: 'AuditLogs', component: () => import('@/views/AuditLogsView.vue'), meta: { title: 'Audit Logs' } },
      { path: 'users', name: 'Users', component: () => import('@/views/UsersView.vue'), meta: { adminOnly: true, title: 'Users' } },
      { path: 'settings', name: 'Settings', component: () => import('@/views/SettingsView.vue'), meta: { title: 'Settings' } }
    ]
  },
  { path: '/:pathMatch(.*)*', redirect: '/' }
]

const router = createRouter({
  history: createWebHistory(),
  routes
})

router.beforeEach(async (to) => {
  const auth = useAuthStore()

  if (!to.meta.public && !auth.isAuthenticated) {
    return { name: 'Login', query: { redirect: to.fullPath } }
  }
  if (to.name === 'Login' && auth.isAuthenticated) {
    return { name: 'Dashboard' }
  }
  if (to.meta.adminOnly && auth.user?.role !== 'ADMIN') {
    return { name: 'Dashboard' }
  }
})

// Each tab says which page it is. Views with a better name (a product) set
// document.title themselves once loaded — see setPageTitle.
router.afterEach((to) => {
  setPageTitle(to.meta.title)
})

export function setPageTitle(...parts) {
  document.title = [...parts.filter(Boolean), 'gearline'].join(' · ')
}

export default router
