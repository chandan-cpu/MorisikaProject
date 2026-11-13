const Product = require('../models/Product.Model');
const cloudinary = require('../config/cloudinary');
const streamifier = require("streamifier");
const slugify = require('slugify');
const { default: mongoose } = require('mongoose');

const createProduct = async (req, res) => {
  try {
    const {
      name,
      description,
      price,
      discountPrice,
      category,
      brand,
      stock,
      featured
    } = req.body;
console.log("reached create product controller");
    //Array to store the image URLs
    let imageUrls = [];

    //If user uploaded the images
    if (req.files && req.files.length > 0) {

      //loop through each file and upload to cloudinary
      for (const file of req.files) {

        // Detect resource type
        let resourceType = "image";
        if (file.mimetype === "application/pdf") {
          resourceType = "raw"; // Cloudinary uses "raw" for PDF
        }
        //upload buffer to cloudinary

        const result= await new Promise((resolve,reject)=>{
          const stream=cloudinary.uploader.upload_stream(
            {
              folder: "uploads",
              resource_type: resourceType,
            },
            (error,result)=>{
              if(error){
                return reject(error);
              }
              resolve(result);
            }
          )
           streamifier.createReadStream(file.buffer).pipe(stream);
        })
        imageUrls.push(result.secure_url);
      
      }
    }

    // Create product using your schema
    const product = new Product({
      name,
      slug: slugify(name, { lower: true }),
      description,
      price,
      discountPrice,
      category,
      brand,
      stock,
      featured,
      images: imageUrls
    })
    await product.save();
    res.status(201).json({
      success: true,
      message: "Product created successfully",
      product
    })
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Server Error",
      error: error.message
    })
  }
}

const updateProduct= async (req,res)=>{
  try {
    const productId=req.params.id;

    //finding the product by id
    const product =await Product.findById(productId);
    if(!product){
      return res.status(404).json({
        success: false,
        message: "Product not found"
      })
    }

    //update text fields if provided
    const fields = [
      "name",
      "description",
      "price",
      "discountPrice",
      "category",
      "brand",
      "stock",
    ];

    fields.forEach(field=>{
      if(req.body[field]!==undefined)
      {
        product[field]=req.body[field];
      }
    })

    // Booleans arrive as strings from FormData ("true"/"false") — cast explicitly
    if (req.body.featured !== undefined) {
      product.featured = req.body.featured === true || req.body.featured === 'true';
    }
    if (req.body.isActive !== undefined) {
      product.isActive = req.body.isActive === true || req.body.isActive === 'true';
    }

       // update slug if name changed
    if (req.body.name) {
      product.slug = slugify(req.body.name, { lower: true });
    }

    // Normalize existing image list (stored as strings, but tolerate object shape)
    const existingUrls = (product.images || []).map((img) =>
      typeof img === 'string' ? img : img.url
    ).filter(Boolean);

    // If the client sends keepImages, keep those and delete the rest from Cloudinary.
    // Otherwise fall back to the old behaviour (replace all when new files arrive).
    let keepImages = null;
    if (req.body.keepImages !== undefined) {
      try {
        keepImages = JSON.parse(req.body.keepImages || '[]');
      } catch {
        keepImages = existingUrls;
      }
    }

    if(req.files && req.files.length>0){
      const toDelete = keepImages !== null
        ? existingUrls.filter((u) => !keepImages.includes(u))
        : existingUrls;

      // Delete removed/old images from Cloudinary before uploading new ones
      for (const url of toDelete) {
        const publicId = getPublicIdFromUrl(url);
        if (publicId) {
          try {
            await cloudinary.uploader.destroy(publicId);
          } catch (err) {
            console.error(`Failed to delete old Cloudinary image ${publicId}:`, err.message);
          }
        }
      }

      let newImageUrls=[];

      for(const file of req.files){
        const result= await new Promise((resolve,reject)=>{
          const stream=cloudinary.uploader.upload_stream(
            {
              folder: "uploads",
              resource_type: file.mimetype === "application/pdf" ? "raw" : "image"
            },
            (error,result)=>{
              if(error){
                return reject(error);
              }
              resolve(result);
            }
          )
           streamifier.createReadStream(file.buffer).pipe(stream);
        })
        newImageUrls.push(result.secure_url);
      }
      product.images = keepImages !== null ? [...keepImages, ...newImageUrls] : newImageUrls;
    } else if (keepImages !== null) {
      // No new files, but the client removed some images — apply keepImages
      const toDelete = existingUrls.filter((u) => !keepImages.includes(u));
      for (const url of toDelete) {
        const publicId = getPublicIdFromUrl(url);
        if (publicId) {
          try {
            await cloudinary.uploader.destroy(publicId);
          } catch (err) {
            console.error(`Failed to delete Cloudinary image ${publicId}:`, err.message);
          }
        }
      }
      product.images = keepImages;
    }

    await product.save();
    res.status(200).json({
      success: true,
      message: "Product updated successfully",
      product
    })
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      message: "Server Error",
      error: error.message
    })
  }
}

// Helper: extract Cloudinary public_id from a secure_url
const getPublicIdFromUrl = (url) => {
  try {
    // URL format: https://res.cloudinary.com/<cloud>/image/upload/v123/uploads/filename.ext
    const parts = url.split('/upload/');
    if (parts.length < 2) return null;
    const pathWithVersion = parts[1]; // e.g. "v123/uploads/filename.ext"
    // Remove the version prefix (v123/)
    const withoutVersion = pathWithVersion.replace(/^v\d+\//, '');
    // Remove file extension
    const publicId = withoutVersion.replace(/\.[^/.]+$/, '');
    return publicId;
  } catch {
    return null;
  }
};

// Helper: delete an array of Cloudinary images
const deleteCloudinaryImages = async (imageUrls) => {
  for (const url of imageUrls) {
    const publicId = getPublicIdFromUrl(url);
    if (publicId) {
      try {
        await cloudinary.uploader.destroy(publicId);
      } catch (err) {
        console.error(`Failed to delete Cloudinary image ${publicId}:`, err.message);
      }
    }
  }
};

const deleteProduct=async(req,res)=>{
  try{
    const productId=req.params.id;

    //Check If the id is valid or not
    if(!mongoose.Types.ObjectId.isValid(productId)){
      return res.status(400).json({
        success:false,
        message:"Invalid Product ID"
      })
    }
    const product=await Product.findById(productId);
    if(!product)
    {
      return res.status(404).json({
        success:false,
        message:"Product not found"
      })
    }

    // Delete images from Cloudinary before removing product
    if (product.images && product.images.length > 0) {
      await deleteCloudinaryImages(product.images);
    }

    await Product.findByIdAndDelete(productId);
    res.status(200).json({
      success:true,
      message:"Product deleted successfully"
    })
  }
  catch(error){
    return res.status(500).json({
      success:false,
      message:"Server Error",
      error:error.message
    })
  }
}

const getAllProduct=async(req,res)=>{
  try{
    //Sanitize & Valid Pagination

    //This is a ofset Paginantion where we skip the number of records based on the page number and limit and then we take the next set of records based on the limit
    // const page=Math.max(1,parseInt(req.query.page ||1));
    // let limit =parseInt(req.queary.limit ||10);
    // limit=Math.min(limit,50);  //Hard limit to prevent abuse

    // const skip=(page-1)*limit;
    const limit=parseInt(req.query.limit ||10);
    const lastId=req.query.lastId;

    let query={isActive:true};

    //Agar lastId provided hai to uske baad ke records fetch karo
    if(lastId){
      query._id={$lt:lastId}; //Fetch records with id less than lastId for next page
    }

    //Search and catagories filter

    if(req.query.search){
      query.name={$regex:req.query.search, $options:'i'};
    }

    const products=await Product.find(query)
    .sort({_id:-1}) //Sort by newest first
    .limit(limit).lean(); //Use lean for faster queries when you don't need mongoose documents

    res.json({
      products,
      nextCursor:products.length>0?products[products.length-1]._id:null, //Next cursor for pagination
      hasMore:products.length===limit //If we got the number of products equal to limit, there might be more products to fetch
    })
  }
  catch(error){
    console.error(error);
    res.status(500).json({
      success:false,
      message:"Server Error",
      error:error.message
    })
  }
}

module.exports = { createProduct, updateProduct, deleteProduct,getAllProduct };