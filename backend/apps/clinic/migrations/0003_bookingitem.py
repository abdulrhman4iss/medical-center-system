import django.core.validators
import django.db.models.deletion
from django.db import migrations, models
MONEY=dict(max_digits=18,decimal_places=2,default=0,validators=[django.core.validators.MinValueValidator(0)])
class Migration(migrations.Migration):
    dependencies=[('clinic','0002_booking_booking_time_booking_customer_and_more')]
    operations=[migrations.CreateModel(name='BookingItem',fields=[
        ('id',models.BigAutoField(auto_created=True,primary_key=True,serialize=False,verbose_name='ID')),
        ('created_at',models.DateTimeField(auto_now_add=True)),
        ('updated_at',models.DateTimeField(auto_now=True)),
        ('quantity',models.DecimalField(verbose_name='الكمية',**MONEY)),
        ('price',models.DecimalField(verbose_name='السعر',**MONEY)),
        ('booking',models.ForeignKey(on_delete=django.db.models.deletion.CASCADE,related_name='items',to='clinic.booking',verbose_name='الحجز')),
        ('clinic',models.ForeignKey(on_delete=django.db.models.deletion.PROTECT,related_name='booking_items',to='clinic.clinic',verbose_name='الخدمة / العيادة')),
    ],options={'verbose_name':'بند حجز','verbose_name_plural':'بنود الحجوزات'})]
