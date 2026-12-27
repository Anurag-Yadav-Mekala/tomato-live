/** Photos a restaurant can choose from. The files are in web/public/food. */
export const photos = [
  'burger-fries', 'butter-chicken', 'chaat', 'chicken-biryani', 'chicken-burger',
  'chicken-pizza', 'chicken-tikka-masala', 'chilli-chicken', 'chocolate-cake', 'coffee',
  'curry-rice', 'dosa', 'dumplings', 'fried-chicken', 'fried-rice',
  'fries', 'ice-cream', 'idli', 'idli-vada', 'kebab',
  'margherita', 'milkshake', 'momos', 'mushroom-pasta', 'mutton-curry',
  'noodles', 'pancakes', 'paneer-butter-masala', 'pav-bhaji', 'penne',
  'pepperoni', 'power-bowl', 'ramen', 'rice-bowl', 'roti-thali',
  'samosa', 'sizzler', 'south-thali', 'spinach-pizza', 'sundae',
  'tea', 'veg-biryani', 'veg-bowl', 'veg-burger', 'veg-curry',
] as const;
export type Photo = (typeof photos)[number];
