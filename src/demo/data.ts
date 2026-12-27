import type { Photo } from '../restaurants/photos.js';

// Invented restaurants, people and prices around central Bengaluru, for demonstrations.

/** name, price in rupees, vegetarian, photo, description */
type Dish = [name: string, rupees: number, veg: boolean, photo: Photo | null, description: string];
export type DemoRestaurant = {
  name: string; owner: string; phone: string; description: string; cuisines: string[]; image: Photo;
  address: string; lat: number; lng: number; prep: number; menu: Record<string, Dish[]>;
};

export const restaurants: DemoRestaurant[] = [
  {
    name: 'Dosa Corner', owner: 'Lakshmi Rao', phone: '+91 90000 10001', image: 'dosa', cuisines: ['South Indian', 'Breakfast'],
    description: 'Crisp dosas and soft idlis, made fresh from morning to night.',
    address: '14 MG Road, Bengaluru', lat: 12.9756, lng: 77.605, prep: 12,
    menu: {
      Dosas: [
        ['Masala Dosa', 90, true, 'dosa', 'Crisp dosa filled with spiced potato, with sambar and chutneys'],
        ['Ghee Roast Dosa', 120, true, 'dosa', 'Paper-thin and roasted in ghee'],
        ['Onion Rava Dosa', 110, true, null, 'Lacy semolina dosa with onion and green chilli'],
      ],
      'Idli and vada': [
        ['Idli Vada', 70, true, 'idli-vada', 'Two idlis and a vada with sambar'],
        ['Steamed Idli', 50, true, 'idli', 'Three soft idlis with coconut chutney'],
      ],
      Meals: [['South Indian Thali', 180, true, 'south-thali', 'Rice, sambar, rasam, two vegetables, curd and papad']],
      Drinks: [
        ['Filter Coffee', 40, true, 'coffee', 'Strong decoction with hot milk'],
        ['Masala Tea', 30, true, 'tea', 'Black tea with ginger and cardamom'],
      ],
    },
  },
  {
    name: 'Biryani House', owner: 'Imran Khan', phone: '+91 90000 10002', image: 'chicken-biryani', cuisines: ['Biryani', 'Mughlai'],
    description: 'Dum biryani cooked in sealed pots, served with raita.',
    address: '8 Residency Road, Bengaluru', lat: 12.9698, lng: 77.61, prep: 18,
    menu: {
      Biryani: [
        ['Chicken Biryani', 260, false, 'chicken-biryani', 'Long-grain rice layered with marinated chicken'],
        ['Mutton Biryani', 340, false, 'chicken-biryani', 'Slow-cooked mutton on the bone'],
        ['Paneer Biryani', 220, true, 'veg-biryani', 'Paneer, saffron and fried onions'],
        ['Vegetable Biryani', 190, true, 'veg-biryani', 'Seasonal vegetables and whole spices'],
      ],
      Kebabs: [['Chicken Seekh Kebab', 240, false, 'kebab', 'Grilled over charcoal, four pieces']],
      Curries: [['Mutton Rogan Josh', 320, false, 'mutton-curry', 'Kashmiri chilli and slow-cooked mutton']],
      Sides: [['Raita', 50, true, null, 'Curd with cucumber and roasted cumin']],
    },
  },
  {
    name: 'Punjab Junction', owner: 'Harpreet Singh', phone: '+91 90000 10003', image: 'butter-chicken', cuisines: ['North Indian', 'Tandoor'],
    description: 'Rich gravies and hot breads from the tandoor.',
    address: '27 Church Street, Bengaluru', lat: 12.9746, lng: 77.6033, prep: 20,
    menu: {
      Starters: [
        ['Paneer Sizzler', 280, true, 'sizzler', 'Paneer and peppers on a hot plate'],
        ['Punjabi Samosa', 60, true, 'samosa', 'Two pieces with mint chutney'],
      ],
      'Main course': [
        ['Butter Chicken', 320, false, 'butter-chicken', 'Tomato and butter gravy, served with naan'],
        ['Chicken Tikka Masala', 330, false, 'chicken-tikka-masala', 'Grilled chicken in a spiced onion gravy'],
        ['Paneer Butter Masala', 270, true, 'paneer-butter-masala', 'Soft paneer in a creamy tomato gravy'],
        ['Kadai Vegetables', 230, true, 'veg-curry', 'Peppers and beans with crushed coriander'],
      ],
      Thali: [['Roti Thali', 210, true, 'roti-thali', 'Two rotis, dal, two vegetables and pickle']],
      Drinks: [['Sweet Lassi', 80, true, null, 'Thick, chilled curd drink']],
    },
  },
  {
    name: 'Pizza Piazza', owner: 'Maria DSouza', phone: '+91 90000 10004', image: 'margherita', cuisines: ['Pizza', 'Italian'],
    description: 'Stone-baked pizzas and fresh pasta.',
    address: '100 Feet Road, Indiranagar, Bengaluru', lat: 12.9719, lng: 77.6385, prep: 20,
    menu: {
      Pizzas: [
        ['Margherita', 260, true, 'margherita', 'Tomato, mozzarella and basil'],
        ['Spinach and Feta', 340, true, 'spinach-pizza', 'Baby spinach, feta and garlic'],
        ['Barbecue Chicken', 380, false, 'chicken-pizza', 'Smoky chicken and red onion'],
        ['Pepperoni', 420, false, 'pepperoni', 'Double pepperoni and mozzarella'],
      ],
      Pasta: [
        ['Penne Arrabbiata', 280, true, 'penne', 'Tomato, garlic and red chilli'],
        ['Mushroom Fettuccine', 310, true, 'mushroom-pasta', 'Mushrooms in a light cream sauce'],
      ],
      Dessert: [['Chocolate Cake Slice', 160, true, 'chocolate-cake', 'Dark chocolate with ganache']],
    },
  },
  {
    name: 'Burger Yard', owner: 'Rohan Shetty', phone: '+91 90000 10005', image: 'burger-fries', cuisines: ['Burgers', 'Fast Food'],
    description: 'Grilled burgers, crisp fries and thick shakes.',
    address: '12 Brigade Road, Bengaluru', lat: 12.9722, lng: 77.6071, prep: 14,
    menu: {
      Burgers: [
        ['Garden Burger', 160, true, 'veg-burger', 'Vegetable patty, lettuce, tomato and cheese'],
        ['Crispy Chicken Burger', 210, false, 'chicken-burger', 'Fried chicken, slaw and chilli mayo'],
        ['Grilled Chicken Burger Meal', 290, false, 'burger-fries', 'With fries'],
      ],
      Sides: [
        ['Parmesan Fries', 130, true, 'fries', 'Skin-on fries with cheese'],
        ['Fried Chicken', 240, false, 'fried-chicken', 'Three crisp pieces'],
      ],
      Shakes: [['Chocolate Shake', 170, true, 'milkshake', 'Topped with cookies']],
    },
  },
  {
    name: 'Wok and Roll', owner: 'Tenzin Dolma', phone: '+91 90000 10006', image: 'noodles', cuisines: ['Chinese', 'Tibetan'],
    description: 'Hot woks, steamed momos and noodle soups.',
    address: '5 St Marks Road, Bengaluru', lat: 12.9716, lng: 77.601, prep: 15,
    menu: {
      Momos: [
        ['Vegetable Momos', 120, true, 'momos', 'Six steamed pieces with chilli dip'],
        ['Chicken Momos', 150, false, 'dumplings', 'Six steamed pieces with chilli dip'],
      ],
      Noodles: [
        ['Hakka Noodles', 170, true, 'noodles', 'Tossed with vegetables and soy'],
        ['Chicken Ramen', 290, false, 'ramen', 'Noodle soup with egg'],
      ],
      Rice: [['Egg Fried Rice', 180, false, 'fried-rice', 'Wok-fried with spring onion']],
      Mains: [['Chilli Chicken', 260, false, 'chilli-chicken', 'With peppers and spring onion']],
    },
  },
  {
    name: 'Green Bowl', owner: 'Ananya Iyer', phone: '+91 90000 10007', image: 'veg-bowl', cuisines: ['Healthy', 'Salads'],
    description: 'Fresh bowls with grains, greens and good protein.',
    address: '3 Lavelle Road, Bengaluru', lat: 12.9708, lng: 77.5985, prep: 10,
    menu: {
      Bowls: [
        ['Rainbow Veg Bowl', 240, true, 'veg-bowl', 'Avocado, chickpeas, greens and seeds'],
        ['Protein Power Bowl', 320, false, 'power-bowl', 'Salmon, egg, corn and greens'],
        ['Korean Rice Bowl', 290, false, 'rice-bowl', 'Egg, vegetables and chilli sauce'],
      ],
      Drinks: [['Lemon Mint Cooler', 90, true, null, 'Fresh lemon, no added sugar']],
    },
  },
  {
    name: 'Chaat Street', owner: 'Vikas Gupta', phone: '+91 90000 10008', image: 'chaat', cuisines: ['Street Food', 'Snacks'],
    description: 'Mumbai and Delhi street food favourites.',
    address: '41 Commercial Street, Bengaluru', lat: 12.9822, lng: 77.6083, prep: 8,
    menu: {
      Chaat: [
        ['Papdi Chaat', 90, true, 'chaat', 'Curd, tamarind chutney and sev'],
        ['Samosa Chaat', 100, true, 'chaat', 'Crushed samosa with chickpeas'],
      ],
      Snacks: [
        ['Pav Bhaji', 130, true, 'pav-bhaji', 'Buttered buns with spiced vegetables'],
        ['Samosa Plate', 50, true, 'samosa', 'Two pieces with chutneys'],
      ],
      Drinks: [['Cutting Chai', 25, true, 'tea', 'Small, strong and sweet']],
    },
  },
  {
    name: 'Sweet Tooth', owner: 'Neha Kulkarni', phone: '+91 90000 10009', image: 'chocolate-cake', cuisines: ['Desserts', 'Ice Cream'],
    description: 'Cakes, sundaes and pancakes for any hour.',
    address: '22 CMH Road, Indiranagar, Bengaluru', lat: 12.9784, lng: 77.6408, prep: 10,
    menu: {
      Desserts: [
        ['Chocolate Fudge Cake', 180, true, 'chocolate-cake', 'Rich, with chocolate drip'],
        ['Brownie Sundae', 190, true, 'sundae', 'Brownie, cream and fudge'],
        ['Honey Pancakes', 200, true, 'pancakes', 'A tall stack with butter'],
      ],
      'Ice cream': [['Strawberry Cone', 90, true, 'ice-cream', 'Single scoop']],
      Shakes: [['Cookie Shake', 170, true, 'milkshake', 'Vanilla and chocolate cookies']],
    },
  },
  {
    name: 'Coastal Curry', owner: 'Suresh Nair', phone: '+91 90000 10010', image: 'curry-rice', cuisines: ['Kerala', 'Seafood'],
    description: 'Coconut curries and rice from the Malabar coast.',
    address: '9 Richmond Road, Bengaluru', lat: 12.9641, lng: 77.6047, prep: 20,
    menu: {
      Curries: [
        ['Malabar Chicken Curry with Rice', 270, false, 'curry-rice', 'Coconut milk and curry leaves'],
        ['Vegetable Stew', 200, true, 'veg-curry', 'Vegetables in light coconut milk'],
      ],
      Meals: [['Kerala Meals', 220, true, 'south-thali', 'Red rice with six sides']],
      Breads: [['Malabar Parotta', 40, true, null, 'Two flaky layered breads']],
    },
  },
];

export const riders = [
  { name: 'Arjun Reddy', phone: '+91 90000 20001', vehicle_type: 'motorcycle', vehicle_number: 'KA 01 AB 1234' },
  { name: 'Fatima Begum', phone: '+91 90000 20002', vehicle_type: 'scooter', vehicle_number: 'KA 03 CD 5678' },
  { name: 'Joseph Mathew', phone: '+91 90000 20003', vehicle_type: 'motorcycle', vehicle_number: 'KA 05 EF 9012' },
  { name: 'Pooja Hegde', phone: '+91 90000 20004', vehicle_type: 'bicycle', vehicle_number: null },
] as const;

export const customers = [
  {
    email: 'customer@demo.test', name: 'Asha Menon', phone: '+91 90000 30001',
    addresses: [
      { label: 'Home', address: '7 Defence Colony, Indiranagar, Bengaluru', lat: 12.9719, lng: 77.6412 },
      { label: 'Work', address: 'Prestige Tower, Residency Road, Bengaluru', lat: 12.9702, lng: 77.6062 },
    ],
  },
  {
    email: 'customer2@demo.test', name: 'Karan Patel', phone: '+91 90000 30002',
    addresses: [{ label: 'Home', address: '18 Cooke Town, Bengaluru', lat: 12.9977, lng: 77.6206 }],
  },
  {
    email: 'customer3@demo.test', name: 'Divya Srinivasan', phone: '+91 90000 30003',
    addresses: [{ label: 'Home', address: '55 Koramangala 4th Block, Bengaluru', lat: 12.9345, lng: 77.6266 }],
  },
];
