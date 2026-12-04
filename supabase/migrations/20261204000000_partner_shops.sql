-- Partner shops that accepted Prezentoskop (WebePartners and Awin): allowed shops with a partner deeplink.
--
-- Their feed products already carry the network's tracked link (products.affiliate_url). The rows below let:
--   - /go and /go/w turn a plain address in these shops (a product found by the web search or the crawler, a paid
--     pick) into the partner link (lib/search/core.ts toOutboundUrl),
--   - the paid AI web search search and open these shops (web_search = true).
-- Deeplink templates (the publisher ids are visible in every link, they are not secrets):
--   WebePartners: https://webep1.com/c/<merchant id>/<publisher id>?fid=<feed id>&r={url_b64}  (base64url address)
--   Awin:         https://www.awin1.com/cread.php?awinmid=<merchant id>&awinaffid=3165347&ued={url}
-- The commission plays no part in picking or ordering products (see /jak-zarabiamy).
alter table public.allowed_shops drop constraint if exists allowed_shops_deeplink_template_check;
alter table public.allowed_shops
  add constraint allowed_shops_deeplink_template_check
  check (deeplink_template is null or position('{url}' in deeplink_template) > 0 or position('{url_b64}' in deeplink_template) > 0);

insert into public.allowed_shops (domain, name, active, has_affiliate, deeplink_template, network, web_search)
values
  ('animaxkot.pl', 'Animax', true, true, 'https://webep1.com/c/13206/6b04d6db23014f344ce72872?fid=dff05d20-8990-44c0-b140-93fcd8f4042c&r={url_b64}', 'webepartners', true),
  ('atdiament.pl', 'ATdiament', true, true, 'https://webep1.com/c/13595/6b04d6db23014f344ce72872?fid=0222fb25-4834-4451-bff7-507827defcbf&r={url_b64}', 'webepartners', true),
  ('cafesguilis.pl', 'Cafes Guilis', true, true, 'https://webep1.com/c/13134/6b04d6db23014f344ce72872?fid=0e848bb5-3b3e-40c8-a139-21dd9dc7dea6&r={url_b64}', 'webepartners', true),
  ('chocobox.pl', 'ChocoBox', true, true, 'https://webep1.com/c/535/6b04d6db23014f344ce72872?fid=fad15c5d-2569-4565-a67b-14c5cdf21dd8&r={url_b64}', 'webepartners', true),
  ('cupandyou.pl', 'Cup&You', true, true, 'https://webep1.com/c/12258/6b04d6db23014f344ce72872?fid=451180e6-5e31-49df-a791-632b870b990d&r={url_b64}', 'webepartners', true),
  ('czajownia.pl', 'Czajownia', true, true, 'https://webep1.com/c/12590/6b04d6db23014f344ce72872?fid=8fc75ba7-8876-4d65-89b1-9e55e7592aa1&r={url_b64}', 'webepartners', true),
  ('forsomeone.pl', 'forsomeone.pl', true, true, 'https://webep1.com/c/12146/6b04d6db23014f344ce72872?fid=4da6793c-6730-4d55-9a1b-621349393341&r={url_b64}', 'webepartners', true),
  ('gadzetyrajdowe.pl', 'gadzetyrajdowe.pl', true, true, 'https://click.webeh1.com/c/12223/6b04d6db23014f344ce72872?fid=9843be76-96e9-4ded-be0f-9c8319483ca1&r={url_b64}', 'webepartners', true),
  ('iluminar.pl', 'Iluminar', true, true, 'https://webep1.com/c/13785/6b04d6db23014f344ce72872?fid=4a9be3de-e2de-4fda-a3c0-e48c962fc0ed&r={url_b64}', 'webepartners', true),
  ('jagadzet.pl', 'Jagadżet.pl', true, true, 'https://webep1.com/c/12428/6b04d6db23014f344ce72872?fid=b449db01-e30b-4043-9932-79c24d27ab57&r={url_b64}', 'webepartners', true),
  ('jubilea.pl', 'Jubilea.pl', true, true, 'https://webep1.com/c/172/6b04d6db23014f344ce72872?fid=1d276772-8e14-4cbe-8492-3a9b80605173&r={url_b64}', 'webepartners', true),
  ('koh-i-noor.pl', 'Koh-i-noor.pl', true, true, 'https://webep1.com/c/12317/6b04d6db23014f344ce72872?fid=c2c340b7-c6ca-46de-aaae-30f74d6351ea&r={url_b64}', 'webepartners', true),
  ('krysztaly3d.pl', 'Kryształy3D', true, true, 'https://webep1.com/c/2008/6b04d6db23014f344ce72872?fid=2fccce7a-f4ab-4025-b2df-4dc829979c1c&r={url_b64}', 'webepartners', true),
  ('ministerstwogadzetow.com', 'Ministerstwo Gadżetów', true, true, 'https://webep1.com/c/297/6b04d6db23014f344ce72872?fid=e4fbb627-3e7a-4437-83ee-058a3a391961&r={url_b64}', 'webepartners', true),
  ('pakamera.pl', 'Pakamera', true, true, 'https://webep1.com/c/11903/6b04d6db23014f344ce72872?fid=49777a24-1981-4a2c-a015-3507842d812f&r={url_b64}', 'webepartners', true),
  ('pets-store.eu', 'Pets store', true, true, 'https://webep1.com/c/13672/6b04d6db23014f344ce72872?fid=f9d667d2-ad5b-4f4b-804d-77e3470021c9&r={url_b64}', 'webepartners', true),
  ('planetaklockow.pl', 'Planeta Klocków', true, true, 'https://webep1.com/c/12727/6b04d6db23014f344ce72872?fid=c59876bc-312c-4599-bde6-9548f8b7ae73&r={url_b64}', 'webepartners', true),
  ('scyzoryki.net', 'scyzoryki.net', true, true, 'https://webep1.com/c/12533/6b04d6db23014f344ce72872?fid=776107db-b242-4129-9f88-20bb063f4746&r={url_b64}', 'webepartners', true),
  ('songea.pl', 'Songea', true, true, 'https://webep1.com/c/12706/6b04d6db23014f344ce72872?fid=9ae2ce9b-6954-4ce8-b2d5-4d8576f194d4&r={url_b64}', 'webepartners', true),
  ('swiezopalona.pl', 'Świeżo Palona', true, true, 'https://webep1.com/c/13170/6b04d6db23014f344ce72872?fid=a5746d3e-8976-47fc-b9d0-4a13b3b6b93b&r={url_b64}', 'webepartners', true),
  ('kadax.pl', 'Kadax', true, true, 'https://www.awin1.com/cread.php?awinmid=72395&awinaffid=3165347&ued={url}', 'awin', true)
on conflict (domain) do update
  set name = excluded.name,
      active = true,
      has_affiliate = true,
      deeplink_template = excluded.deeplink_template,
      network = excluded.network;
