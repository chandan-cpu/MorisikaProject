import { Boxes, LayoutDashboard, LogOut, Menu, Package, Store, Star, Tags } from 'lucide-react';
import React from 'react';
import { useDispatch } from 'react-redux';
import { useSidebar } from '../../context/SidebarContext';
import { useLocation, useNavigate } from 'react-router-dom';
import { logoutUser } from '../../../redux/authThunk';

const menu = [
  { icon: LayoutDashboard, label: 'Dashboard & Orders', path: '/admin' },
  { icon: Package, label: 'Products', path: '/admin/products' },
  { icon: Boxes, label: 'Inventory', path: '/admin/inventory' },
  { icon: Tags, label: 'Categories', path: '/admin/categories' },
  { icon: Star, label: 'Reviews', path: '/admin/reviews' },
  { icon: Store, label: 'View Store', path: '/' },
];

const SideMenu = () => {
  const { sidebarOpen, toggleSidebar } = useSidebar();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const { pathname } = useLocation();

  const handleLogout = async () => {
    await dispatch(logoutUser());
    navigate('/login');
  };

  return (
    <div className={`${sidebarOpen ? 'w-64' : 'w-20'} bg-white border-r border-gray-200 transition-all duration-300 fixed h-full`}>
      <div className="p-4 border-b border-gray-200">
        <h1 className={`font-bold text-blue-600 ${!sidebarOpen && 'hidden'}`}>GiftShop Admin</h1>
        <button onClick={toggleSidebar} className="p-2 hover:bg-gray-100 rounded-lg">
          <Menu className="w-5 h-5" />
        </button>
      </div>

      <nav className="p-4 space-y-2">
        {menu.map((item) => (
          <button
            key={item.path}
            onClick={() => navigate(item.path)}
            className={`flex items-center space-x-2 p-2 rounded-lg w-full text-left hover:bg-gray-100 ${pathname === item.path ? 'bg-gray-200' : ''}`}
          >
            <item.icon className="w-5 h-5" />
            {sidebarOpen && <span>{item.label}</span>}
          </button>
        ))}
        <button
          onClick={handleLogout}
          className="flex items-center space-x-2 p-2 rounded-lg w-full text-left hover:bg-gray-100 text-red-600"
        >
          <LogOut className="w-5 h-5" />
          {sidebarOpen && <span>Logout</span>}
        </button>
      </nav>
    </div>
  );
};

export default SideMenu;
